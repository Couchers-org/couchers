# Makefile for the Python API client, for local development
# Run 'make [command]' in app/client to execute the specified command
# There are no "image", "test" or "run" targets, because the client is a library without tests.
.SILENT:
MAKEFLAGS += --no-print-directory

.PHONY: default
default: prebuild deps

# Generates the Python protobuf bindings, see app/Makefile.
.PHONY: prebuild
prebuild:
	$(MAKE) -C .. protos-python

.PHONY: deps
deps:
	uv sync

.PHONY: format
format:
	uv run ruff check . --fix && uv run ruff format .

.PHONY: lint
lint:
	uv run ruff check .
