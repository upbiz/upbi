import type { Db } from "./db";
import { id, unavailable } from "./common";
import { once } from "./receipts";
import { lockBrain } from "./db";

export async function evidence(
  db: Db,
  brain: string,
  label: string,
  excerpt: string,
  restricted = true,
) {
  const source = id();
  await db.query(
    "INSERT INTO sources(brain,id,label,excerpt,restricted) VALUES ($1,$2,$3,$4,$5)",
    [brain, source, label, excerpt, restricted],
  );
  return source;
}
// The fixture supplies source content and the authenticated caller supplies the brain binding.
export async function chamberFixture(
  db: Db,
  brain: string,
  recordId: string,
  eventId: string,
) {
  // The fixture adapter binds the authenticated contributor and tenant before ingestion.
  await lockBrain(db, brain);
  const proposed = "Office managers organizing team breakfasts";
  return once(
    db,
    brain,
    "chamber",
    "member-worksheet",
    eventId,
    { recordId, proposed },
    async () => {
      const current = (
        await db.query(
          "SELECT revision,data FROM knowledge WHERE brain=$1 AND id=$2 AND type='Audience' AND approved",
          [brain, recordId],
        )
      ).rows[0];
      if (!current) throw unavailable();
      const source = await evidence(
        db,
        brain,
        "Chamber member worksheet (fixture)",
        "Daybreak identifies office managers who book team breakfasts as the intended audience.",
      );
      const proposal = id();
      await db.query(
        `INSERT INTO proposals(brain,id,record_id,field_id,base_revision,base_value,proposed_value,evidence_id,submitted_by,submitter_label)
       VALUES ($1,$2,$3,'brief:audience',$4,$5,$6,$7,'chamber','Market District Chamber')`,
        [
          brain,
          proposal,
          recordId,
          current.revision,
          JSON.stringify(current.data.text),
          JSON.stringify(proposed),
          source,
        ],
      );
      return { id: proposal, status: "pending" };
    },
  );
}
