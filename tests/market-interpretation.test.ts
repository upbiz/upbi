import test from "node:test";
import assert from "node:assert/strict";
import { interpret } from "../server/market-context/interpret";

test("mixed actuality and intent abstain until the owner clarifies", () => {
  assert.deepEqual(
    interpret("We serve museums and hope to reach schools."),
    [],
  );
  assert.deepEqual(
    interpret("We previously served museums. We target schools.").map(
      (a) => a.term,
    ),
    ["audience.historical", "audience.desired"],
  );
  assert.deepEqual(
    interpret(
      "Our customers operate in healthcare. Our desired customer sector is software.",
    ).map((a) => a.term),
    ["industry.served", "industry.desired"],
  );
});
test("explicit constraints keep units, perspective and force", () => {
  assert.deepEqual(
    interpret("We require chains with at least five employees.").at(-1),
    {
      term: "audience.size",
      value: { dimension: "employeeCount", min: 5 },
      strength: "required",
      certainty: "explicit",
    },
  );
  assert.ok(
    !interpret("We prefer small chains.").some(
      (a) => a.term === "audience.size",
    ),
  );
  assert.equal(
    interpret("We do not offer mail-order bread.")[0].strength,
    "excluded",
  );
  assert.equal(interpret("We might want referrals from everyone.").length, 0);
});
