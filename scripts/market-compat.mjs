import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const file = "docs/contract/market-context/manifest.json",
  manifest = JSON.parse(readFileSync(file));
assert.equal(
  manifest.definitions["company-catalog.json"],
  "f7c74eaea4ac050ad4f49a59175ddc009a98b976c83ed1d281a4e03a4ae027f8",
  "The published company.catalog@1.0.0 definition is immutable.",
);
const tag = manifest.profile.replace("@", "-v");
if (
  execFileSync("git", ["tag", "--list", tag], { encoding: "utf8" }).trim() ===
  tag
) {
  const prior = JSON.parse(
    execFileSync("git", ["show", "refs/tags/" + tag + ":" + file], {
      encoding: "utf8",
    }),
  );
  assert.deepEqual(
    manifest,
    prior,
    "Published pin changed; issue a new version.",
  );
}
console.log("Catalog and published profile compatibility verified.");
