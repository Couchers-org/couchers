#!/bin/sh
# Builds the API and backend protobuf definitions to generate Python bindings under:
#   gen/python/api
#   gen/python/backend
#   gen/python/descriptors.pb
#   gen/python/python.tar.gz
#
# Usage: generate_python.sh [--auto-container]
#   --auto-container: run in the GRPC container if dependencies are not installed locally.
#   On macOS it always runs in the container, with or without this flag.
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
GEN_DIR="$SCRIPT_DIR/gen/python"
PROTO_IMAGE=registry.gitlab.com/couchers/grpc

USE_CONTAINER=
if [ "$(uname -s)" = "Darwin" ]; then
  # Always use the container on macOS: the steps below rely on GNU sed and tar, which macOS lacks.
  USE_CONTAINER=1
elif [ "$1" = "--auto-container" ]; then
  # Keep running locally if all dependencies are installed, otherwise rerun in the container.
  if ! { command -v protoc \
    && command -v grpc_python_plugin \
    && command -v protoc-gen-mypy \
    && command -v protoc-gen-mypy_grpc \
    && command -v python3; } >/dev/null 2>&1; then
    USE_CONTAINER=1
  fi
fi

if [ -n "$USE_CONTAINER" ]; then
  if ! command -v docker >/dev/null 2>&1; then
    echo "error: docker is required to generate the python protos (always on macOS, otherwise when the protoc dependencies are missing)" >&2
    exit 1
  fi
  docker pull -q "$PROTO_IMAGE" >/dev/null
  # The container runs as root, so pass the host user to chown the generated files back.
  exec docker run --rm -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
    -v "$SCRIPT_DIR:/app" -w /app "$PROTO_IMAGE" ./generate_python.sh
fi

# Switch to script directory
cd "$SCRIPT_DIR" || exit 1

# create the directories if they don't exist
rm -rf "$GEN_DIR"
mkdir -p "$GEN_DIR/api"
mkdir -p "$GEN_DIR/backend"

# relax_strict_optional_primitives allows passing None to Message.__init__
MYPY_OUT_OPTS="quiet,relax_strict_optional_primitives"
MYPY_GRPC_OUT_OPTS="quiet,only_sync"

# generate API protos and grpc stuff
find api -name '*.proto' | protoc -I api \
  --plugin=protoc-gen-grpc_python=$(which grpc_python_plugin) \
  --include_imports --include_source_info \
  \
  --descriptor_set_out "$GEN_DIR/descriptors.pb" \
  \
  --python_out="$GEN_DIR/api" \
  --grpc_python_out="$GEN_DIR/api" \
  --mypy_out="${MYPY_OUT_OPTS}:$GEN_DIR/api" \
  --mypy_grpc_out="${MYPY_GRPC_OUT_OPTS}:$GEN_DIR/api" \
  \
  $(xargs)

# create internal backend protos
(find backend -name '*.proto' | protoc -I backend \
  --plugin=protoc-gen-grpc_python=$(which grpc_python_plugin) \
  --python_out="$GEN_DIR/backend" \
  --grpc_python_out="$GEN_DIR/backend" \
  --mypy_out="${MYPY_OUT_OPTS}:$GEN_DIR/backend" \
  --mypy_grpc_out="${MYPY_GRPC_OUT_OPTS}:$GEN_DIR/backend" \
  $(xargs))

# fixup python3 relative imports with oneliner from
# https://github.com/protocolbuffers/protobuf/issues/1491#issuecomment-690618628
sed -i -E 's/^import.*_pb2/from . &/' "$GEN_DIR/api"/*.py
sed -i -E 's/^from google.api/from .google.api/' "$GEN_DIR/api"/*.py
sed -i -E 's/^from google.api/from ./' "$GEN_DIR/api/google/api"/*.py
# same for the type stubs, otherwise mypy can't resolve sibling modules, and google.api resolves to the untyped
# googleapis-common-protos package, silently turning those types into Any
sed -i -E 's/^import ([a-z0-9_]+_pb2)$/from . import \1/' "$GEN_DIR/api"/*.pyi
sed -i -E -e 's/^import google\.api\.([a-z0-9_]+)$/from .google.api import \1/' -e 's/\bgoogle\.api\.([a-z0-9_]+_pb2)\./\1./g' "$GEN_DIR/api"/*.pyi
sed -i -E -e 's/^import google\.api\.([a-z0-9_]+)$/from . import \1/' -e 's/\bgoogle\.api\.([a-z0-9_]+_pb2)\./\1./g' "$GEN_DIR/api/google/api"/*.pyi
# the backend protos are compiled from their parent directory, so they import e.g. "internal.x_pb2"
for dir in "$GEN_DIR/backend"/*/; do
  pkg=$(basename "$dir")
  sed -i -E "s/^from $pkg import/from . import/" "$dir"*.py
  sed -i -E -e "s/^import $pkg\.([a-z0-9_]+)$/from . import \1/" -e "s/\b$pkg\.([a-z0-9_]+_pb2)\./\1./g" "$dir"*.pyi
done

# delete TypeVar definitions and Stub classes from _grpc.pyi files
# these are not used, and cause huge memory consumption when type-checking.
# Also patches method parameters to accept CouchersContext and sqlalchemy Session.
# Uses "{} +" because find ignores the exit status of "-exec ... \;", which would hide postprocessing failures.
find "$GEN_DIR/api" -name '*_grpc.pyi' -type f -exec python3 postprocess_grpc_stubs.py {} +

(cd "$GEN_DIR" && tar czf python.tar.gz --transform 's,^api,proto,' api)

if [ -n "$HOST_UID" ]; then
  chown "$HOST_UID:$HOST_GID" "$SCRIPT_DIR/gen"
  chown -R "$HOST_UID:$HOST_GID" "$GEN_DIR"
fi
