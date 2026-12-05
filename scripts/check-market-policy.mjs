import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { openPurgeAudit } from "../docs/contract/market-context/audit-store.mjs";
const u = new URL(process.env.DATABASE_URL),
  cfg = JSON.parse(await readFile(process.argv[2]));
if (
  !/^\/upbi_(open|cloud)_rc1$/.test(u.pathname) ||
  !["127.0.0.1", "localhost"].includes(u.hostname) ||
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(cfg.origin)
)
  throw Error("Isolated issuer required");
const db = new pg.Client({ connectionString: u.href });
await db.connect();
try {
  const audit = await openPurgeAudit(db),
    run = randomUUID(),
    at = Date.now() - 1000;
  await audit.save([{ run, at, action: "withdraw", outcome: "purged" }]);
  assert.equal((await audit.read(run)).length, 1);
  await assert.rejects(
    audit.save([
      {
        run,
        at,
        action: "withdraw",
        outcome: "purged",
        explanation: "not allowed",
      },
    ]),
  );
  await db.query(
    "UPDATE market_purge_receipts SET at=now()-interval '30 days' WHERE run_ref=$1",
    [run],
  );
  assert.deepEqual(await audit.read(run), []);
  await audit.prune();
  assert.equal(
    (
      await db.query("SELECT 1 FROM market_purge_receipts WHERE run_ref=$1", [
        run,
      ])
    ).rowCount,
    0,
  );
  const path = cfg.origin + "/api/v1/market-context",
    ownerBody = async (body) => {
      const res = await fetch(path + "/owner?businessId=" + cfg.brain, {
        method: "POST",
        headers: {
          Cookie: "upbi_owner=" + cfg.owner,
          Origin: cfg.origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 200);
      return res.json();
    };
  const originId = randomUUID();
  await db.query(
    "INSERT INTO sources(brain,id,label,excerpt,restricted) VALUES($1,$2,'Existing evidence','We serve utilities.',true)",
    [cfg.brain, originId],
  );
  const s = await ownerBody({
    operation: "interpret",
    scope: "company",
    origin: "public-evidence",
    wording: "We serve utilities.",
    sourceLabel: "Existing evidence",
    sourceId: originId,
  });
  const a = s.assertions[0],
    g = await ownerBody({
      operation: "grant",
      app: "policy-check",
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      records: [{ id: a.id, revision: a.revision, rights: ["evaluate"] }],
    });
  const read = () =>
    fetch(path + "/context?profile=business.market-context@1.0.0-rc.1", {
      headers: { Authorization: "Bearer " + g.token },
    });
  assert.equal((await (await read()).json()).assertions.length, 1);
  await db.query("UPDATE sources SET active=false WHERE brain=$1 AND id=$2", [
    cfg.brain,
    originId,
  ]);
  assert.equal((await (await read()).json()).assertions.length, 0);
  const user = randomUUID(),
    actor = createHash("sha256")
      .update("user:" + user)
      .digest("hex");
  await db.query(
    'INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,\'Synthetic reviewer\',$2,true)',
    [user, user + "@fixture.invalid"],
  );
  await db.query(
    "INSERT INTO website_brains(brain,issuer,run_id) VALUES($1,$2,$1)",
    [cfg.brain, cfg.origin],
  );
  await db.query(
    "INSERT INTO website_members(brain,actor,role) VALUES($1,$2,'owner')",
    [cfg.brain, actor],
  );
  assert.equal((await read()).status, 401);
  await db.query("UPDATE market_grants SET owner_actor=$1 WHERE id=$2", [
    "user:" + user,
    g.grantId,
  ]);
  assert.equal((await read()).status, 200);
  await db.query(
    "INSERT INTO site_account_status(user_id,suspended) VALUES($1,true)",
    [user],
  );
  assert.equal((await read()).status, 401);
  await db.query(
    "UPDATE site_account_status SET suspended=false WHERE user_id=$1",
    [user],
  );
  await db.query(
    "UPDATE website_members SET role='contributor' WHERE brain=$1 AND actor=$2",
    [cfg.brain, actor],
  );
  assert.equal((await read()).status, 401);
  console.log(
    "PASS restricted audit retention, parent source withdrawal, repurposed legacy credential, current owner membership and suspension.",
  );
} finally {
  await db.end();
}
