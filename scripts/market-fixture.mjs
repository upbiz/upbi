import pg from "pg";
import { randomBytes, createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
const dbUrl = new URL(process.env.DATABASE_URL);
const origin = new URL(process.env.UPBI_BASE_URL);
const loopback = (h) => ["127.0.0.1", "localhost", "[::1]"].includes(h);
if (
  !loopback(dbUrl.hostname) ||
  !/^\/upbi_(open|cloud)_rc1$/.test(dbUrl.pathname) ||
  !loopback(origin.hostname)
)
  throw Error(
    "A dedicated loopback conformance database and issuer are required.",
  );
const out = process.argv[2];
if (!out) throw Error("Supply a private fixture credential output path.");
const client = new pg.Client({ connectionString: dbUrl.href });
await client.connect();
try {
  const brain = "market-test-" + randomBytes(8).toString("hex"),
    owner = randomBytes(32).toString("base64url");
  await client.query(
    "INSERT INTO brains(id,issuer,name,owner_hash) VALUES($1,$2,$3,$4)",
    [
      brain,
      origin.origin,
      "Synthetic market test",
      createHash("sha256").update(owner).digest("hex"),
    ],
  );
  await writeFile(
    out,
    JSON.stringify({ brain, owner, origin: origin.origin }),
    { flag: "wx", mode: 0o600 },
  );
} finally {
  await client.end();
}
