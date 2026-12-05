import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const contract = new URL("../docs/contract/market-context/", import.meta.url);
const load = async (name) =>
  JSON.parse(await readFile(new URL(name, contract), "utf8"));
const authorized = await load("authorized.json");
const withdrawn = await load("withdrawn.json");
// The pinned rc.1 schema needs these two conditional-schema lint exceptions.
const ajv = new Ajv2020({
  strict: true,
  strictRequired: false,
  strictTypes: false,
});
addFormats(ajv);
const validate = ajv.compile(await load("response.schema.json"));

for (const [kind, envelope, field] of [
  ["snapshot", authorized, "assertions"],
  ["changes", withdrawn, "updated"],
]) {
  const response = (assertion) => ({ ...envelope, [field]: [assertion] });
  const offering = authorized.assertions.find(
    (a) => a.term === "offering.product",
  );
  const territory = authorized.assertions.find(
    (a) => a.term === "market.served",
  );

  test(`${kind} checks source wording and citation separately from display`, () => {
    for (const [detail, right, otherRight] of [
      ["wording", "wording", "cite"],
      ["citation", "cite", "wording"],
    ]) {
      const fact = { ...offering, [detail]: "Synthetic source detail" };
      assert.equal(
        validate(
          response({ ...fact, rights: ["evaluate", "display", otherRight] }),
        ),
        false,
      );
      assert.equal(
        validate(response({ ...fact, rights: ["evaluate", right] })),
        true,
      );
    }
    assert.equal(
      validate(response({ ...offering, rights: ["display"] })),
      false,
    );
  });

  test(`${kind} checks offering scope and the grant's owner-team audience`, () => {
    const scoped = response(territory);
    assert.equal(validate(scoped), true);
    assert.equal(validate(response({ ...territory, offeringId: null })), false);
    assert.equal(validate(response({ ...territory, scope: "company" })), false);
    assert.equal(
      validate({
        ...scoped,
        grant: { ...scoped.grant, audience: "counterparty" },
      }),
      false,
    );
  });
}
