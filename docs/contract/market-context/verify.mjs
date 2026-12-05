import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const root = new URL("./", import.meta.url),
  sha = (b) => createHash("sha256").update(b).digest("hex");
const manifestBody = await readFile(new URL("manifest.json", root));
const manifest = JSON.parse(manifestBody);
if (process.argv[2])
  assert.equal(
    sha(manifestBody),
    process.argv[2].toLowerCase(),
    "Untrusted manifest digest",
  );
for (const [file, expected] of Object.entries(manifest.files)) {
  assert.ok(/^[\w.-]+$/.test(file) && !file.startsWith("."));
  assert.equal(sha(await readFile(new URL(file, root))), expected, file);
}
console.log(
  manifest.profile +
    " verified " +
    Object.keys(manifest.files).length +
    " files; manifest " +
    sha(manifestBody),
);
