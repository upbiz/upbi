import assert from "node:assert/strict";
import { test } from "node:test";
import fixtures from "./cases.json";
import { evaluateInstallation, type Order, type Policy } from "./evaluate";

test("applies only the signed or effective policy and preserves independent check evidence", () => {
  const at = fixtures.asOf;
  const base: Order = {
    id: "fixture",
    reference: "K16",
    revision: 3,
    installationDate: at,
    quoteIssuedOn: at,
    signedOn: null,
    signedPolicyRevision: null,
    customerClass: "retail",
    dealerApproved: false,
    clearedPercent: fixtures.baselinePercent,
    finance: "pending",
    financePolicyRevision: null,
    finish: "passed",
    installer: "eligible",
    installerDate: at,
  };
  const baseline: Policy = {
    id: "p1",
    revision: 1,
    effectiveOn: null,
    depositPercent: fixtures.baselinePercent,
    dealerException: true,
  };
  const next: Policy = {
    id: "p2",
    revision: 2,
    effectiveOn: fixtures.effectiveOn,
    depositPercent: fixtures.newPercent,
    dealerException: true,
  };
  const evaluate = (order: Order, policies = [baseline, next]) =>
    evaluateInstallation(order, policies, at, at, at + "T12:00:00Z");
  const orders: Record<string, Order> = {
    K16: {
      ...base,
      clearedPercent: 40,
      finish: "failed",
      installerDate: "2027-01-04",
    },
    "NEW-RETAIL": { ...base, reference: "NEW-RETAIL" },
    "SIGNED-RETAIL": {
      ...base,
      reference: "SIGNED-RETAIL",
      quoteIssuedOn: "2026-12-20",
      signedOn: "2026-12-22",
      signedPolicyRevision: 1,
      finance: "cleared",
      financePolicyRevision: 1,
    },
    "APPROVED-DEALER": {
      ...base,
      reference: "APPROVED-DEALER",
      customerClass: "dealer",
      dealerApproved: true,
      clearedPercent: null,
    },
    "EARLIER-UNSIGNED": {
      ...base,
      reference: "EARLIER-UNSIGNED",
      quoteIssuedOn: "2026-12-20",
    },
  };
  for (const {
    reference,
    check,
    expected,
    reason,
    threshold,
  } of fixtures.cases) {
    const actual = evaluate(orders[reference]);
    const found = actual.checks.find((item) => item.kind === check);
    assert.equal(found?.state, expected, reference);
    assert.equal(found?.reason, reason, reference);
    assert.equal(actual.dispatchAuthorized, false);
    if (threshold !== undefined)
      assert.equal(actual.policy?.depositPercent ?? null, threshold, reference);
  }
  assert.equal(evaluate(base, [baseline]).status, "pending");
  assert.equal(
    evaluate(orders.K16).checks[1].evidence[0].serviceDate,
    "2027-01-04",
  );
  assert.deepEqual(
    evaluate({ ...orders.K16, finish: "pending" }).checks[0].evidence,
    [],
  );
  assert.equal(
    evaluate({
      ...orders["APPROVED-DEALER"],
      finance: "cleared",
      financePolicyRevision: 2,
    }).status,
    "checks_met",
  );
  assert.equal(
    evaluate({
      ...orders["APPROVED-DEALER"],
      finance: "cleared",
      financePolicyRevision: 1,
    }).status,
    "pending",
  );
  assert.equal(
    evaluate({ ...orders["EARLIER-UNSIGNED"], signedOn: "2027-01-08" }).policy,
    null,
  );
});
