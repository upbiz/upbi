// An optional server-side PostgreSQL sink, owned by the consuming application.
export async function openPurgeAudit(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS market_purge_receipts(
    run_ref uuid NOT NULL, at timestamptz NOT NULL, action text NOT NULL CHECK(action IN ('withdraw','revalidate','disconnect','expire')),
    outcome text NOT NULL CHECK(outcome='purged'), PRIMARY KEY(run_ref,at,action))`);
  await db.query("REVOKE ALL ON market_purge_receipts FROM PUBLIC");
  await db.query(
    "CREATE INDEX IF NOT EXISTS market_receipt_expiry ON market_purge_receipts(at)",
  );
  const prune = () =>
    db.query(
      "DELETE FROM market_purge_receipts WHERE at<=clock_timestamp()-interval '30 days'",
    );
  await prune();
  return {
    prune,
    async save(receipts) {
      for (const r of receipts) {
        if (
          Object.keys(r).sort().join() !== "action,at,outcome,run" ||
          !Number.isFinite(r.at) ||
          r.outcome !== "purged"
        )
          throw Error("A content-free purge receipt is required.");
        await db.query(
          `INSERT INTO market_purge_receipts(run_ref,at,action,outcome)
          SELECT $1,$2,$3,$4 WHERE $2::timestamptz>clock_timestamp()-interval '30 days' AND $2::timestamptz<=clock_timestamp()
          ON CONFLICT DO NOTHING`,
          [r.run, new Date(r.at), r.action, r.outcome],
        );
      }
    },
    async read(run) {
      return (
        await db.query(
          `SELECT run_ref AS run,at,action,outcome FROM market_purge_receipts
        WHERE run_ref=$1 AND at>clock_timestamp()-interval '30 days' ORDER BY at`,
          [run],
        )
      ).rows;
    },
  };
}
