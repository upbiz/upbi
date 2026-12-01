import { Pool, type PoolClient } from "pg";

const state = globalThis as typeof globalThis & { upbiPool?: Pool };
export function pool() {
  if (!process.env.DATABASE_URL)
    throw new Error("DATABASE_URL is required. Run pnpm demo:setup.");
  return (state.upbiPool ??= new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 8,
  }));
}
export type Db = PoolClient;
export async function transaction<T>(
  fn: (db: Db) => Promise<T>,
  readOnly = false,
) {
  const db = await pool().connect();
  try {
    await db.query(
      readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN",
    );
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}
export async function lockBrain(db: Db, brain: string) {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    brain,
  ]);
}
