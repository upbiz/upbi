import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2020.js";
import formats from "ajv-formats";
import assert from "node:assert/strict";
const base = fileURLToPath(
  new URL("../docs/contract/market-context/", import.meta.url),
);
const local = [
  "profile.json",
  "response.schema.json",
  "openapi.json",
  "authorized.json",
  "redacted.json",
  "withdrawn.json",
  "businesses.json",
  "crm-mapping.json",
  "crm-mapping.mjs",
  "consumer.mjs",
  "consumer.test.mjs",
  "audit-store.mjs",
  "verify.mjs",
  "check-http.mjs",
  "conformance.mjs",
  "HANDOFF.md",
  "CHANGELOG.md",
];
const files = new Map();
for (const name of local)
  files.set(
    name,
    (await readFile(path.join(base, name), "utf8")).replaceAll("\r\n", "\n"),
  );
for (const [name, src] of [
  ["company-catalog.json", "company-catalog.json"],
  ["registry.json", "registry.json"],
])
  files.set(
    name,
    (await readFile(path.join(base, "..", src), "utf8")).replaceAll(
      "\r\n",
      "\n",
    ),
  );
const sha = (s) => createHash("sha256").update(s).digest("hex");
const canonical = (o) =>
  Array.isArray(o)
    ? o.map(canonical)
    : o && typeof o === "object"
      ? Object.fromEntries(
          Object.keys(o)
            .sort()
            .map((k) => [k, canonical(o[k])]),
        )
      : o;
const parse = (name) => JSON.parse(files.get(name));
const profile = parse("profile.json"),
  catalog = parse("company-catalog.json");
assert.equal(catalog.fields.length, 401);
assert.equal(
  catalog.fields.find((f) => f.id === "fld_0017").meaning,
  "Customer markets the company intends to serve.",
);
const ajv = new Ajv({ strictTypes: false, strictRequired: false });
formats(ajv);
const validate = ajv.compile(parse("response.schema.json"));
for (const n of ["authorized.json", "redacted.json", "withdrawn.json"])
  assert.ok(validate(parse(n)), JSON.stringify(validate.errors));
const manifest = {
  profile: profile.id,
  catalog: catalog.id,
  definitions: Object.fromEntries(
    [
      "profile.json",
      "response.schema.json",
      "company-catalog.json",
      "registry.json",
    ].map((n) => [n, sha(JSON.stringify(canonical(parse(n))))]),
  ),
  files: Object.fromEntries([...files].map(([n, v]) => [n, sha(v)])),
};
const output = JSON.stringify(manifest, null, 2) + "\n";
if (process.argv[2] === "--update") {
  await writeFile(path.join(base, "manifest.json"), output);
} else {
  assert.equal(
    (await readFile(path.join(base, "manifest.json"), "utf8")).replaceAll(
      "\r\n",
      "\n",
    ),
    output,
    "Release manifest drift",
  );
}
if (process.argv[2] === "--out") {
  const dir = path.resolve(process.argv[3]);
  await mkdir(dir, { recursive: false });
  for (const [name, body] of files)
    await writeFile(path.join(dir, name), body, { flag: "wx" });
  await writeFile(path.join(dir, "manifest.json"), output, { flag: "wx" });
}
console.log(
  profile.id +
    " verified " +
    files.size +
    " files; manifest SHA-256 " +
    sha(output),
);
