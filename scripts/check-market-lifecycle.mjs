import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import pg from "pg";
import Ajv from "ajv/dist/2020.js";
import formats from "ajv-formats";
import { MarketView } from "../docs/contract/market-context/consumer.mjs";
const cfg = JSON.parse(await readFile(process.argv[2])),
  url = new URL(process.env.DATABASE_URL);
if (
  !["127.0.0.1", "localhost"].includes(url.hostname) ||
  !/^\/upbi_(open|cloud)_rc1$/.test(url.pathname) ||
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(cfg.origin)
)
  throw Error("Dedicated synthetic issuer and database required");
const pin = "business.market-context@1.0.0-rc.1",
  root = cfg.origin + "/api/v1/market-context",
  ctx = root + "/context?profile=" + pin;
const manage = async (body) => {
  const r = await fetch(root + "/owner?businessId=" + cfg.brain, {
    method: "POST",
    headers: {
      Origin: cfg.origin,
      Cookie: "upbi_owner=" + cfg.owner,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  assert.equal(r.status, 200);
  return r.json();
};
const statement = (wording, patch = {}) =>
  manage({
    operation: "interpret",
    scope: "company",
    origin: "owner",
    sourceLabel: "Synthetic interview",
    wording,
    ...patch,
  });
const issue = (rows) =>
  manage({
    operation: "grant",
    app: "lifecycle",
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    records: rows.map((a) => ({
      id: a.id,
      revision: a.revision,
      rights: ["evaluate", "display"],
    })),
  });
const ajax = async (token, href = ctx) =>
  fetch(href, { headers: { Authorization: "Bearer " + token } });
const ajv = new Ajv({ strictTypes: false, strictRequired: false });
formats(ajv);
const validate = ajv.compile(
  JSON.parse(
    await readFile(
      new URL(
        "../docs/contract/market-context/response.schema.json",
        import.meta.url,
      ),
    ),
  ),
);
const initial = await statement("We provide pump maintenance."),
  old = initial.assertions[0],
  oldGrant = await issue([old]);
const renamed = await statement("We provide scheduled pump maintenance.", {
  statementId: initial.statementId,
  expectedRevision: initial.revision,
});
assert.equal(renamed.assertions[0].id, old.id);
assert.ok(renamed.assertions[0].revision > old.revision);
assert.equal((await (await ajax(oldGrant.token)).json()).assertions.length, 0);
const split = await statement(
  "We provide pump repair. We provide pump inspection.",
  { statementId: initial.statementId, expectedRevision: renamed.revision },
);
assert.equal(split.assertions.length, 2);
assert.ok(split.assertions.every((a) => a.id !== old.id));
const selected = await issue(split.assertions),
  current = await (await ajax(selected.token)).json(),
  db = new pg.Client({ connectionString: url.href });
await db.connect();
try {
  const expired = await db.query(
    "UPDATE market_cursors SET expires_at=now()-interval '1 second' WHERE grant_id=$1 AND id=$2",
    [selected.grantId, current.cursor],
  );
  assert.equal(expired.rowCount, 1);
} finally {
  await db.end();
}
assert.equal(
  (
    await ajax(
      selected.token,
      root + "/changes?profile=" + pin + "&cursor=" + current.cursor,
    )
  ).status,
  404,
);
const refreshed = await (await ajax(selected.token)).json();
assert.notEqual(refreshed.cursor, current.cursor);
assert.ok(validate(refreshed));
const original = await statement("We prefer referrals from conservators.");
const target = original.assertions.find((a) => a.term === "partner.class"),
  g = await issue([target]);
let displayed = null,
  reads = 0,
  watch = false,
  notify;
const invalidated = new Promise((r) => (notify = r));
const v = new MarketView({
  issuer: cfg.origin,
  businessId: cfg.brain,
  app: "lifecycle",
  token: g.token,
  readUrl: ctx,
  profile: pin,
  validate,
  fetcher: (...args) => {
    reads++;
    return fetch(...args);
  },
  onInvalidate: () => {
    displayed = null;
    if (watch) notify(performance.now());
  },
});
displayed = await v.evaluate(
  "display",
  (rows) => rows.find((a) => a.id === target.id)?.value,
);
assert.equal(displayed, "conservators");
await manage({
  operation: "withdraw",
  assertionId: target.id,
  expectedRevision: target.revision,
});
const withdrawnAt = performance.now(),
  readsAtWithdrawal = reads;
watch = true;
let timeout;
const deadline = new Promise((_, reject) => {
  timeout = setTimeout(
    () => reject(Error("One-minute purge bound exceeded")),
    60000,
  );
});
try {
  const clearedAt = await Promise.race([invalidated, deadline]);
  assert.equal(displayed, null);
  assert.equal(reads, readsAtWithdrawal);
  const elapsed = clearedAt - withdrawnAt;
  assert.ok(elapsed >= 0 && elapsed < 60000);
  assert.equal(
    await v.deliver(
      (a) => a.some((f) => f.id === target.id),
      (x) => x,
    ),
    false,
  );
  console.log(
    JSON.stringify({
      renameAndSplit: true,
      expiredCursor: true,
      observedIdlePurgeMs: Math.round(elapsed),
      idleReads: reads - readsAtWithdrawal - 1,
      serializedSnapshotBytes: Buffer.byteLength(JSON.stringify(refreshed)),
    }),
  );
} finally {
  clearTimeout(timeout);
  v.disconnect();
}
