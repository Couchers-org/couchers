# Makefile for the frontend of the application
# Run 'make [command]' in app/web to execute the specified command
.SILENT:

.PHONY: default
default: protos

# Generate the TypeScript protobuf bindings into proto/.
.PHONY: protos
protos:
	$(MAKE) -C ../proto ts
	mkdir -p proto
	rsync --recursive --checksum --delete ../proto/gen/ts/api/ proto/
