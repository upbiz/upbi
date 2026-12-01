import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { transaction, pool } from "../server/db";

export async function migrate() {
  await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext('upbi-schema'))");
    await db.query(
      "CREATE TABLE IF NOT EXISTS upbi_migrations (name text PRIMARY KEY, digest text NOT NULL, applied_at timestamptz DEFAULT now())",
    );
    for (const name of (await readdir("db/migrations"))
      .filter((n) => n.endsWith(".sql"))
      .sort()) {
      const sql = (await readFile(join("db/migrations", name), "utf8")).replace(
        /\r\n/g,
        "\n",
      );
      const digest = createHash("sha256").update(sql).digest("hex");
      const previous = await db.query(
        "SELECT digest FROM upbi_migrations WHERE name=$1",
        [name],
      );
      if (previous.rowCount) {
        if (previous.rows[0].digest !== digest)
          throw new Error("Changed migration: " + name);
        continue;
      }
      await db.query(sql);
      await db.query(
        "INSERT INTO upbi_migrations(name,digest) VALUES ($1,$2)",
        [name, digest],
      );
      console.log("Applied " + name);
    }
  });
}
if (basename(process.argv[1] ?? "") === "migrate.ts")
  migrate()
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => pool().end());
