# Root makefile for the application
# Run 'make [command]' in app to execute the specified command
#
# 'make' or 'make prebuild' generates code necessary by individual components.
# 'make up-*** / down-***' targets build and start containers for app services.
#
# backend, client, media, web and mobile also have their own makefiles for local development.
.SILENT:
MAKEFLAGS += --no-print-directory

.PHONY: default
default: prebuild

# Generates all code needed by services.
.PHONY: prebuild
prebuild: protos

# Incrementally generates protobuf bindings and copies them to all source trees that need them.
.PHONY: protos
protos: protos-python protos-ts

# Copy by mirroring unchanged files and cleaning up old ones.
COPY_PROTOS := rsync --recursive --checksum --delete --exclude=__pycache__

.PHONY: protos-python
protos-python:
	$(MAKE) -C proto python
	mkdir -p backend/src/couchers/proto client/src/couchers/proto/google/api media/src/media/proto
	$(COPY_PROTOS) proto/gen/python/api/ proto/gen/python/backend/ proto/gen/python/descriptors.pb backend/src/couchers/proto/
	$(COPY_PROTOS) --exclude=__init__.py proto/gen/python/api/ client/src/couchers/proto/
	touch $(addprefix client/src/couchers/proto/,__init__.py google/__init__.py google/api/__init__.py)
	$(COPY_PROTOS) proto/gen/python/api/ media/src/media/proto/
	$(COPY_PROTOS) proto/gen/python/descriptors.pb proxy/descriptors.pb

.PHONY: protos-ts
protos-ts:
	$(MAKE) -C proto ts
	mkdir -p web/proto mobile/proto
	$(COPY_PROTOS) proto/gen/ts/api/ web/proto/
	$(COPY_PROTOS) proto/gen/ts/api/ mobile/proto/

# Builds the docker images of all services.
.PHONY: images
images: prebuild
	$(MAKE) -C backend image
	$(MAKE) -C media image
	$(MAKE) -C web image
	docker compose build proxy
	docker build -t app-nginx nginx
	docker build -t app-prometheus prometheus

# Builds and starts all backend services in docker.
.PHONY: up-backend
up-backend: protos-python
	docker compose up -d --build --wait

# Builds and starts everything the backend depends on, for running the backend itself outside of docker.
.PHONY: up-backend-deps
up-backend-deps: protos-python
	docker compose -f docker-compose.local-backend.yml up -d --build --wait

# Stops all services started by up-backend or up-backend-deps.
.PHONY: down-backend
down-backend:
	docker compose down

# Starts a Postgres container for backend tests. On ARM64 (Apple Silicon Macs, ARM Linux), it
# builds a Postgis image locally, because there are no official images for ARM, and using the
# amd64 image via emulation makes tests 4x slower.
# Note: creating postgis extension takes several seconds, and we don't want to do it on
# every test run.
TEST_COMPOSE_FILES = -f docker-compose.test.yml $(if $(filter arm64 aarch64,$(shell uname -m)),-f docker-compose.test.arm64.yml)

.PHONY: up-test-db
up-test-db:
	docker compose $(TEST_COMPOSE_FILES) up -d --wait --no-deps postgres_tests
	docker compose $(TEST_COMPOSE_FILES) exec postgres_tests psql -U postgres -c \
		"CREATE EXTENSION IF NOT EXISTS postgis; \
		 CREATE EXTENSION IF NOT EXISTS pg_trgm; \
		 CREATE EXTENSION IF NOT EXISTS btree_gist; \
		 CREATE EXTENSION IF NOT EXISTS pg_stat_statements"

.PHONY: down-test-db
down-test-db:
	docker compose -f docker-compose.test.yml down
