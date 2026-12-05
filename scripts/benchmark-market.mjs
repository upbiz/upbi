import pg from "pg";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const cfg = JSON.parse(await readFile(process.argv[2], "utf8"));
const url = new URL(process.env.DATABASE_URL);
if (
  !["127.0.0.1", "localhost"].includes(url.hostname) ||
  !/^\/upbi_(open|cloud)_rc1$/.test(url.pathname) ||
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(cfg.origin)
)
  throw Error("Synthetic loopback benchmark only");
const db = new pg.Client({ connectionString: url.href });
await db.connect();
const profile = "business.market-context@1.0.0-rc.1",
  members = [];
const hash = (v) => createHash("sha256").update(v).digest("hex");
async function populate(count) {
  const added = Array.from({ length: count }, () => ({
    brain: "bench-" + randomUUID(),
    statement: randomUUID(),
    source: randomUUID(),
    fact: randomUUID(),
    grant: randomUUID(),
    token: randomBytes(32).toString("base64url"),
  }));
  const fields =
    "(brain text,statement uuid,source text,fact uuid,grantid uuid,tokenhash text)";
  const input = JSON.stringify(
    added
      .map((x) => ({ ...x, grantid: x.grant, tokenhash: hash(x.token) }))
      .map(({ token, ...x }) => x),
  );
  const source = " FROM jsonb_to_recordset($1) AS x" + fields;
  const ownerHash = hash(randomBytes(32));
  await db.query("BEGIN");
  try {
    for (const [query, extra] of [
      [
        "INSERT INTO brains(id,issuer,name,owner_hash) SELECT brain,$2,'Synthetic benchmark',md5(brain)||$3",
        [cfg.origin, ownerHash],
      ],
      [
        "INSERT INTO \"user\"(id,name,email,\"emailVerified\") SELECT brain,'Synthetic owner',brain||'@fixture.invalid',true",
        [],
      ],
      [
        "INSERT INTO website_brains(brain,issuer,run_id) SELECT brain,$2,brain",
        [cfg.origin],
      ],
      [
        "INSERT INTO website_members(brain,actor,role) SELECT brain,encode(sha256(convert_to('user:'||brain,'UTF8')),'hex'),'owner'",
        [],
      ],
      [
        "INSERT INTO sources(brain,id,label,excerpt,restricted) SELECT brain,source,'Synthetic','We provide inspections.',true",
        [],
      ],
      [
        "INSERT INTO market_statements(brain,id,revision,source_id,origin,scope) SELECT brain,statement,1,source,'owner','company'",
        [],
      ],
      [
        "INSERT INTO market_assertions(brain,id,statement_id,revision,term,value,strength,certainty,method,review,scope) SELECT brain,fact,statement,1,'offering.service',to_jsonb('inspections'::text),'unspecified','explicit','upbi.market-rules@1','owner-confirmed','company'",
        [],
      ],
      [
        "INSERT INTO market_grants(id,brain,app,owner_actor,token_hash,expires_at) SELECT grantid,brain,'benchmark','user:'||brain,tokenhash,now()+interval '1 hour'",
        [],
      ],
      [
        "INSERT INTO market_releases(brain,grant_id,assertion_id,revision,display,wording,cite) SELECT brain,grantid,fact,1,true,false,false",
        [],
      ],
    ])
      await db.query(query + source, [input, ...extra]);
    await db.query("COMMIT");
    members.push(...added);
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  }
}
const calls = async () =>
  Number(
    (
      await db.query(
        "SELECT coalesce(sum(calls),0) AS n FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) AND query NOT ILIKE '%pg_stat_statements%' AND upper(trim(query)) NOT IN ('BEGIN','COMMIT','ROLLBACK')",
      )
    ).rows[0].n,
  );
async function read(member, op, cursor) {
  const started = performance.now(),
    res = await fetch(
      cfg.origin +
        "/api/v1/market-context/" +
        op +
        "?profile=" +
        profile +
        (cursor ? "&cursor=" + cursor : ""),
      {
        headers: { Authorization: "Bearer " + member.token },
        redirect: "error",
      },
    );
  assert.equal(res.status, 200);
  const data = await res.json();
  if (op === "context") assert.equal(data.assertions.length, 1);
  else assert.equal(data.updated.length + data.removed.length, 0);
  return { ms: performance.now() - started, cursor: data.cursor };
}
function distribution(values) {
  const a = values.sort((x, y) => x - y);
  const p = (f) => +a[Math.ceil(a.length * f) - 1].toFixed(2);
  return { samples: a.length, p50Ms: p(0.5), p95Ms: p(0.95), p99Ms: p(0.99) };
}
const rows = [];
try {
  for (const connected of [1, 100, 1000]) {
    await populate(connected - members.length);
    for (const active of [...new Set([1, Math.min(connected, 100)])]) {
      for (let i = 0; i < active; i++)
        members[i].cursor = (await read(members[i], "context")).cursor;
      for (const op of ["context", "changes"]) {
        const before = await calls(),
          latencies = [],
          count = Math.max(32, active);
        for (let i = 0; i < count; i += 4) {
          const batch = await Promise.all(
            Array.from({ length: Math.min(4, count - i) }, (_, j) => {
              const m = members[(i + j) % active];
              return read(m, op, op === "changes" ? m.cursor : null);
            }),
          );
          latencies.push(...batch.map((x) => x.ms));
        }
        rows.push({
          connected,
          active,
          operation: op,
          ...distribution(latencies),
          databaseStatementsPerRead: +(
            ((await calls()) - before) /
            count
          ).toFixed(2),
        });
      }
    }
  }
  console.log(
    JSON.stringify(
      { provider: url.pathname.slice(6, -4), concurrency: 4, rows },
      null,
      2,
    ),
  );
} finally {
  await db.end();
}
