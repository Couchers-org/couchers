#!/bin/sh
#
# Builds a deployment manifest JSON file.
#
# The manifest describes a release: which commit it corresponds to, what the
# current alembic migration head is, the Docker image and digest for each service,
# and the checksum of the web static bundle.
#
# Expected environment variables (set by GitLab CI and default before_script):
#   CI_COMMIT_SHA, CI_COMMIT_SHORT_SHA, CI_COMMIT_REF_NAME,
#   CI_COMMIT_TIMESTAMP, CI_PIPELINE_ID, CI_REGISTRY_IMAGE, SLUG,
#   COMMIT_NUMBER, DISPLAY_VERSION
#
# Usage:
#   build_manifest.sh <migrations_dir> <digests_dir> <web_bundle> <output_dir>
#
# Output:
#   <output_dir>/deploy/manifests/<padded_commit_number>-<short_sha>.json

set -eu

MIGRATIONS_DIR="$1"
DIGESTS_DIR="$2"
WEB_BUNDLE="$3"
OUTPUT_DIR="$4"

# Extract highest ordinal migration number
ALEMBIC_HEAD=$(ls "$MIGRATIONS_DIR" | grep -oE '^[0-9]{4}' | sort -n | tail -1)
if [ -z "$ALEMBIC_HEAD" ]; then
    echo "ERROR: No migrations found in $MIGRATIONS_DIR" >&2
    exit 1
fi

for image in backend media web proxy nginx prometheus; do
    if ! grep -qE '^sha256:[0-9a-f]{64}$' "$DIGESTS_DIR/$image"; then
        echo "ERROR: No digest for $image in $DIGESTS_DIR" >&2
        exit 1
    fi
done

WEB_SHA256=$(sha256sum < "$WEB_BUNDLE" | cut -d ' ' -f 1)

PADDED=$(printf "%06d" "$COMMIT_NUMBER")
MANIFEST_KEY="deploy/manifests/${PADDED}-${CI_COMMIT_SHORT_SHA}.json"
OUTPUT_PATH="${OUTPUT_DIR}/${MANIFEST_KEY}"

mkdir -p "$(dirname "$OUTPUT_PATH")"

cat > "$OUTPUT_PATH" <<EOF
{
  "commit_sha": "${CI_COMMIT_SHA}",
  "commit_short_sha": "${CI_COMMIT_SHORT_SHA}",
  "commit_number": ${COMMIT_NUMBER},
  "slug": "${SLUG}",
  "display_version": "${DISPLAY_VERSION}",
  "branch": "${CI_COMMIT_REF_NAME}",
  "timestamp": "${CI_COMMIT_TIMESTAMP}",
  "alembic_head": "${ALEMBIC_HEAD}",
  "pipeline_id": "${CI_PIPELINE_ID}",
  "images": {
    "backend": "${CI_REGISTRY_IMAGE}/backend:${SLUG}@$(cat "$DIGESTS_DIR/backend")",
    "media": "${CI_REGISTRY_IMAGE}/media:${SLUG}@$(cat "$DIGESTS_DIR/media")",
    "web": "${CI_REGISTRY_IMAGE}/web:${SLUG}@$(cat "$DIGESTS_DIR/web")",
    "proxy": "${CI_REGISTRY_IMAGE}/proxy:${SLUG}@$(cat "$DIGESTS_DIR/proxy")",
    "nginx": "${CI_REGISTRY_IMAGE}/nginx:${SLUG}@$(cat "$DIGESTS_DIR/nginx")",
    "prometheus": "${CI_REGISTRY_IMAGE}/prometheus:${SLUG}@$(cat "$DIGESTS_DIR/prometheus")"
  },
  "static": {
    "web": "https://${CI_COMMIT_SHORT_SHA}--web-static.preview.couchershq.org/static-${CI_PIPELINE_ID}-${CI_COMMIT_SHA}.tar.gz",
    "web_sha256": "${WEB_SHA256}"
  }
}
EOF

cat "$OUTPUT_PATH"
echo ""
echo "Written to $OUTPUT_PATH"
