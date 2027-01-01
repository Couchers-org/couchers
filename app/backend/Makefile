# Makefile for the backend of the application
# Run 'make [command]' in app/backend to execute the specified command
.SILENT:
MAKEFLAGS += --no-print-directory

UV_VERSION=0.13.7
ROOT_DIR := $(dir $(realpath $(lastword $(MAKEFILE_LIST))))

DB_PASSWORD := "203d805f4b62c0a1b2f1f6b82d4583dfe563ec1619b83ce22ee414e8376a25e7"
DB_CONNECTION_STRING := "postgresql://postgres:${DB_PASSWORD}@localhost:6545/postgres"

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
	docker compose -f ../docker-compose.yml build backend

.PHONY: setup
setup:
	curl -fsSL https://astral.sh/uv/${UV_VERSION}/install.sh | sh


# Connect to the local development database
# Usage:
# make db
.PHONY: db
db:
	PGPASSWORD=203d805f4b62c0a1b2f1f6b82d4583dfe563ec1619b83ce22ee414e8376a25e7 \
	psql -h localhost -p 6545 -U postgres -d postgres

.PHONY: format
format:
	uv run ruff check --select I --fix . && uv run ruff check . --fix && uv run ruff format .

.PHONY: lint
lint: mypy

.PHONY: mypy
mypy: prebuild
	uv run mypy src

# Generate a new database migration by comparing models to an empty database
# Usage:
# make revision                     → generates migration with default message
# make revision m='Add users table' → generates migration with custom message
.PHONY: revision
revision: prebuild
	uv run --with 'docker' python revision.py $(if $(m),-m '$(m)',)

# Downgrade the local database to the previous migration. Good if you ran a migration on a branch and will run the backend on another branch after.
# Usage:
# make downgrade
.PHONY: downgrade
downgrade: prebuild
	DATABASE_CONNECTION_STRING="postgresql://postgres:203d805f4b62c0a1b2f1f6b82d4583dfe563ec1619b83ce22ee414e8376a25e7@localhost:6545/postgres" \
	uv run alembic downgrade -1

# Upgrade the local database to the next migration. Upgrade already happens automatically when you run the backend via docker compose.
# Usage:
# make upgrade
.PHONY: upgrade
upgrade: prebuild
	DATABASE_CONNECTION_STRING="postgresql://postgres:203d805f4b62c0a1b2f1f6b82d4583dfe563ec1619b83ce22ee414e8376a25e7@localhost:6545/postgres" \
	uv run alembic upgrade +1

# Shortcuts to start and stop the test database, see app/Makefile.
.PHONY: up-test-db
up-test-db:
	$(MAKE) -C .. up-test-db

.PHONY: down-test-db
down-test-db:
	$(MAKE) -C .. down-test-db

# Run backend tests with optional file argument
# Usage:
# make test                    → runs all tests
# make test file=test_file.py → runs tests in a specific file
# make test file=test_file.py::TestClass::test_method → runs a specific test
.PHONY: test
test: prebuild
	uv run pytest $(if $(file),src/tests/$(file),src/tests)


# Run backend tests in Docker
# Usage:
# make docker-test                    → runs all tests
# make docker-test file=test_file.py → runs tests in a specific file
.PHONY: docker-test
docker-test: prebuild
	$(eval COMPOSE_FILES := -f ../docker-compose.test.yml $(if $(filter arm64 aarch64,$(shell uname -m)),-f ../docker-compose.test.arm64.yml))
	docker compose $(COMPOSE_FILES) up -d --wait postgres_tests
	docker compose $(COMPOSE_FILES) run --rm --build \
		-v $(ROOT_DIR):/app \
		-v /app/.venv \
		-e DATABASE_CONNECTION_STRING=postgresql://postgres:06b3890acd2c235c41be0bbfe22f1b386a04bf02eedf8c977486355616be2aa1@postgres_tests:6544/testdb \
		--no-deps \
		backend_test_runner \
		pytest $(if $(file),src/tests/$(file),src/tests) --disable-warnings

.PHONY: teardown-docker-test
teardown-docker-test:
	docker compose -f ../docker-compose.test.yml down


.PHONY: up-deps
up-deps:
	$(MAKE) -C .. up-backend-deps

# Run backend locally with all needed dependencies (db etc).
# You can also execute "run_locally.py" from an IDE to attach a debugger to it
# (be sure to run "make up-deps" before!)
.PHONY: run
run: prebuild up-deps
	uv run src/run_locally.py
