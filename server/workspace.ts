import type { Db } from "./db";
import type { Brain } from "./common";
import { readKnowledge, project } from "./knowledge";
import { activeGrants, publicGrant } from "./permissions";
import { reviews } from "./reviews";
export async function workspace(db: Db, brain: Brain) {
  const data = await readKnowledge(db, brain),
    active = await activeGrants(db, brain.id);
  const grants = (
    await db.query("SELECT * FROM grants WHERE brain=$1 ORDER BY app_name", [
      brain.id,
    ])
  ).rows;
  const context = project(data).context;
  const display = (
    await db.query<{ record_id: string; title: string; collection: string }>(
      "SELECT record_id,title,collection FROM card_presentation WHERE brain=$1",
      [brain.id],
    )
  ).rows;
  const order = (
    await db.query(
      "SELECT guest_count,pickup_at FROM demo_orders WHERE brain=$1",
      [brain.id],
    )
  ).rows[0];
  const migrationReview = (
    await db.query(
      `SELECT m.predecessor,k.data->'value' AS value,s.label AS source,m.review_reason AS reason
    FROM size_migrations m JOIN knowledge k ON k.brain=m.brain AND k.id=m.predecessor JOIN sources s ON s.brain=k.brain AND s.id=k.source_id
    WHERE m.brain=$1 AND m.review_reason IS NOT NULL AND s.active ORDER BY m.predecessor`,
      [brain.id],
    )
  ).rows;
  const history = (
    await db.query(
      `SELECT h.record_id,h.revision,h.value,h.recorded_at,s.label FROM record_history h JOIN sources s ON s.brain=h.brain AND s.id=h.source_id WHERE h.brain=$1 AND s.active ORDER BY revision`,
      [brain.id],
    )
  ).rows;
  return {
    context,
    display,
    migrationReview,
    order: {
      guestCount: order?.guest_count ?? 10,
      pickupAt: order?.pickup_at?.toISOString() ?? "2026-12-02T13:45:00Z",
    },
    reviews: await reviews(db, data, active),
    grants: grants.map((g) => ({
      ...publicGrant(brain, g),
      active: active.some((a) => a.id === g.id),
      state: g.revoked_at
        ? "revoked"
        : active.some((a) => a.id === g.id)
          ? "active"
          : "expired",
    })),
    history: history.map((h) => ({
      recordId: h.record_id,
      revision: h.revision,
      value: h.value,
      source: h.label,
      at: h.recorded_at.toISOString(),
    })),
    entryDetails: data.records
      .filter((r) => r.type === "KnowledgeEntry")
      .map((r) => ({
        id: r.id,
        body: r.data.body as string,
        about: r.data.about as string[],
        revision: r.revision as number,
        visibility: r.visibility,
        status: r.approved ? "Approved" : "Pending",
        source: data.sources.find((s) => s.id === r.source_id)?.label,
      })),
  };
}
export type Workspace = Awaited<ReturnType<typeof workspace>>;
