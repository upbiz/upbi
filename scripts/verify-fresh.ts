import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { Pool } from "pg";

// Own a new database and a separate production listener for the entire run.
async function main() {
  const admin = new Pool({ connectionString: process.env.DATABASE_URL });
  const name = "upbi_accept_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = "/" + name;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("Fresh acceptance requires a local PostgreSQL cluster.");
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw Error("Port unavailable.");
  const port = address.port;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const base = "http://127.0.0.1:" + port;
  const env = {
    ...process.env,
    DATABASE_URL: url.toString(),
    UPBI_BASE_URL: base,
    UPBI_DEMO: "1",
    CRON_SECRET: randomUUID(),
  };
  const command = (file: string) =>
    execFileSync(process.execPath, ["--import", "tsx", file], {
      env,
      stdio: "inherit",
      windowsHide: true,
    });
  let app: ReturnType<typeof spawn> | undefined;
  let created = false;
  try {
    await admin.query("CREATE DATABASE " + name);
    created = true;
    command("scripts/migrate.ts");
    const db = new Pool({ connectionString: url.toString() });
    let migrations;
    try {
      const list = () =>
        db
          .query(
            "SELECT name,digest,applied_at FROM upbi_migrations ORDER BY name",
          )
          .then((x) => x.rows);
      migrations = await list();
      assert.ok(migrations.length >= 4);
      assert.equal(
        (await db.query("SELECT count(*) AS n FROM brains")).rows[0].n,
        "0",
      );
      command("scripts/migrate.ts");
      assert.deepEqual(await list(), migrations);
    } finally {
      await db.end();
    }
    app = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      { env, stdio: "inherit", windowsHide: true },
    );
    let ready = false;
    for (let n = 0; n < 100; n++) {
      if (app.exitCode !== null)
        throw Error("Fresh app exited before health check.");
      try {
        ready = (await fetch(base + "/?fresh=1")).ok;
      } catch {}
      if (ready) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(ready, "Fresh app could not serve consent.");
    assert.equal((await fetch(base + "/api/jobs/tick")).status, 401);
    const tick = await fetch(base + "/api/jobs/tick", {
      headers: { Authorization: "Bearer " + env.CRON_SECRET },
    });
    assert.equal(tick.status, 200);
    assert.deepEqual(await tick.json(), {
      processed: 0,
      imports: { completed: 0, failed: 0 },
    });
    console.log("PASS scheduled import tick requires the cron secret.");
    command("tests/site-admin.ts");
    command("tests/walkthrough.ts");
    command("tests/milestone.ts");
    command("tests/website.ts");
    command("tests/source-connections.ts");
    command("tests/workspace-connectors.ts");
    await mkdir(".local", { recursive: true });
    const report = {
      runAt: new Date().toISOString(),
      database: "New, empty PostgreSQL database on loopback",
      server: (await admin.query("show server_version")).rows[0].server_version,
      migrations: migrations.map((r) => r.name),
      secondRun: "identical checksums and application timestamps",
      productionBuild: true,
      walkthrough: JSON.parse(
        await readFile(".local/walkthrough-proof.json", "utf8"),
      ).checks,
      additional: JSON.parse(
        await readFile(".local/milestone-proof.json", "utf8"),
      ).checks,
    };
    await writeFile(
      ".local/fresh-acceptance.json",
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(
      "PASS Fresh PostgreSQL database, idempotent migrations and production acceptance suites.",
    );
  } finally {
    if (app && app.exitCode === null) {
      const stopped = once(app, "exit");
      app.kill();
      await stopped;
    }
    if (created && /^upbi_accept_[0-9a-f]{32}$/.test(name))
      await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
    await admin.end();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
