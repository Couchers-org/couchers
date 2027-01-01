# Makefile for the frontend of the application
# Run 'make [command]' in app/web to execute the specified command
.SILENT:
MAKEFLAGS += --no-print-directory

.PHONY: default
default: prebuild deps

# Generates the TypeScript protobuf bindings (see app/Makefile) and translation stats.
.PHONY: prebuild
prebuild: translation-stats
	$(MAKE) -C .. protos-ts

# Incrementally installs dependencies.
# The stamp file is in node_modules so that deleting node_modules triggers a reinstall.
.PHONY: deps
deps: node_modules/.install-stamp

node_modules/.install-stamp: package.json yarn.lock
	yarn install
	touch $@

# Not using docker-compose.yaml, because it forces an x86 image, which fails to build under emulation on ARM.
# This builds the development image. Production uses Dockerfile.prod, see app/.gitlab-ci.yml.
.PHONY: image
image: prebuild
	docker build -t web-frontend .

.PHONY: format
format: deps
	yarn format

.PHONY: lint
lint: deps
	yarn lint

.PHONY: test
test: prebuild deps
	yarn test

.PHONY: run
run: prebuild deps
	yarn start

.PHONY: FORCE
FORCE: # Target that forces always rebuilding

# Generate translation progress stats.
TRANSLATION_STATS_FILE := i18n/translationStats.gen.json

.PHONY: translation-stats
translation-stats: ${TRANSLATION_STATS_FILE}

${TRANSLATION_STATS_FILE}: FORCE
	node scripts/generate-translation-stats.js "${TRANSLATION_STATS_FILE}"
