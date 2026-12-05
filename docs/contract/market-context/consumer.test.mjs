import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { MarketView } from "./consumer.mjs";
const example = JSON.parse(
  readFileSync(new URL("./authorized.json", import.meta.url)),
);
const opts = {
  issuer: example.issuer,
  businessId: example.businessId,
  app: example.grant.app,
  token: "fixture",
  readUrl: "/api/v1/market-context/context",
  profile: example.profile,
  validate: (x) => Array.isArray(x.assertions),
  clock: () => Date.parse("2026-12-05T00:00:00Z"),
};
const ok = (data) => ({ ok: true, json: async () => data });
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
test("a late response cannot restore a disconnected projection", async () => {
  const pending = deferred();
  let calls = 0;
  const v = new MarketView({
    ...opts,
    fetcher: () => {
      calls++;
      return pending.promise;
    },
  });
  const first = v.refresh();
  v.disconnect();
  pending.resolve(ok(example));
  await assert.rejects(first);
  await assert.rejects(
    v.deliver(
      (a) => a,
      () => assert.fail("stale delivery"),
    ),
  );
  assert.equal(calls, 1);
});
test("unsupported required semantics remove dependent facts; display rejects internal-only evidence", async () => {
  let data = structuredClone(example),
    invalidations = 0;
  const v = new MarketView({
    ...opts,
    onInvalidate: () => invalidations++,
    fetcher: async () => ok(data),
  });
  assert.ok(
    !(await v.evaluate("display", (a) => a)).some((x) => x.id === "roasters"),
  );
  data.assertions[0].requiredExtensions = ["unknown:eligibility"];
  assert.deepEqual(await v.evaluate("display", (a) => a), []);
  assert.ok(v.receipts().some((r) => r.action === "withdraw"));
  assert.ok(invalidations >= 2);
  data = structuredClone(example);
  data.assertions[0].extensions = { "unknown:decoration": 1 };
  assert.ok((await v.evaluate("display", (a) => a)).length);
  await assert.rejects(
    v.deliver(
      async () => 1,
      () => assert.fail("async delivery"),
    ),
  );
  v.disconnect();
});
test("idle instances issue no background reads; access errors and audit expiry fail closed", async () => {
  let now = opts.clock(),
    count = 0;
  const v = new MarketView({
    ...opts,
    clock: () => now,
    fetcher: async () => {
      count++;
      return { ok: false };
    },
  });
  assert.equal(count, 0);
  await assert.rejects(v.evaluate("display", (a) => a));
  assert.equal(count, 1);
  assert.equal(v.receipts().length, 1);
  now += 30 * 86400000;
  assert.deepEqual(v.receipts(), []);
});
