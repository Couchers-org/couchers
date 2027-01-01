# Makefile for the mobile app, for local development
# Run 'make [command]' in app/mobile to execute the specified command
.SILENT:
MAKEFLAGS += --no-print-directory

.PHONY: default
default: prebuild deps

# Generates the TypeScript protobuf bindings, see app/Makefile.
.PHONY: prebuild
prebuild:
	$(MAKE) -C .. protos-ts

# Incrementally installs dependencies.
# The stamp file is in node_modules so that deleting node_modules triggers a reinstall.
.PHONY: deps
deps: node_modules/.install-stamp

node_modules/.install-stamp: package.json package-lock.json
	npm install
	touch $@

.PHONY: format
format: prebuild deps
	npm run format

.PHONY: lint
lint: prebuild deps
	npm run lint

.PHONY: test
test: prebuild deps
	npm test

# Starts the dev server for the Couchers Dev Tool app.
.PHONY: run
run: prebuild deps
	npm run start:devtool
