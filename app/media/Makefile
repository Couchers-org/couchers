# Makefile for the media server, for local development
# Run 'make [command]' in app/media to execute the specified command
# There is no "run" target, because the media server only runs in docker (see "make up-backend" in app).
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

.PHONY: image
image: prebuild
	docker compose -f ../docker-compose.yml build media

.PHONY: format
format:
	uv run ruff check . --fix && uv run ruff format .

.PHONY: lint
lint:
	uv run ruff check .

.PHONY: test
test: prebuild
	uv run pytest src
