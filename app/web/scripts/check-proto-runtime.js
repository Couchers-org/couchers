// Fails if the generated protobuf code calls methods that the installed google-protobuf
// does not have. This happens when the protoc JS plugin and the google-protobuf runtime
// are not from the same major version, and otherwise only shows up in the browser as
// "reader.readPackedInt64 is not a function" when a response is deserialized.
//
// Usage: node scripts/check-proto-runtime.js [directory with the generated *_pb.js files]
// eslint-disable-next-line
const fs = require("fs");
// eslint-disable-next-line
const path = require("path");
// eslint-disable-next-line
const jspb = require("google-protobuf");
// eslint-disable-next-line
const packageJson = require("google-protobuf/package.json");

const protoDir = path.resolve(process.argv[2] || path.join(__dirname, "..", "proto"));

const runtime = {
  reader: jspb.BinaryReader.prototype,
  writer: jspb.BinaryWriter.prototype,
  "jspb.Message": jspb.Message,
};
const CALL = /\b(reader|writer|jspb\.Message)\.([A-Za-z0-9_]+)\(/g;

const files = fs.existsSync(protoDir) ? fs.readdirSync(protoDir).filter((name) => name.endsWith("_pb.js")) : [];
if (files.length === 0) {
  console.error(`No generated *_pb.js files found in ${protoDir}. Run "make protos" first.`);
  process.exit(1);
}

const missing = new Map();
for (const file of files) {
  const source = fs.readFileSync(path.join(protoDir, file), "utf8");
  for (const [, receiver, method] of source.matchAll(CALL)) {
    if (typeof runtime[receiver][method] === "function") continue;
    const call = `${receiver}.${method}`;
    if (!missing.has(call)) missing.set(call, new Set());
    missing.get(call).add(file);
  }
}

if (missing.size > 0) {
  console.error(`The generated protos call methods that google-protobuf ${packageJson.version} does not have:`);
  for (const [call, callers] of missing) {
    console.error(`  ${call} (${[...callers].slice(0, 3).join(", ")}${callers.size > 3 ? ", ..." : ""})`);
  }
  console.error(
    "The protoc JS plugin used to generate the protos must match the major version of google-protobuf in package.json.",
  );
  process.exit(1);
}

console.log(`Generated protos match google-protobuf (${files.length} files checked).`);
