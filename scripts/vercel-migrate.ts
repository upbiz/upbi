import { migrate } from "./migrate";
import { pool } from "../server/db";
async function main() {
  if (
    process.env.VERCEL_ENV !== "production" ||
    process.env.UPBI_MIGRATE_DURING_BUILD !== "1"
  )
    return;
  if (process.env.DATABASE_URL_UNPOOLED)
    process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;
  try {
    await migrate();
  } finally {
    await pool().end();
  }
}
main().catch((e) => {
  console.error("Production schema migration failed.", e.message);
  process.exitCode = 1;
});
