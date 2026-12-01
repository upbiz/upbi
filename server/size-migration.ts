import { id } from "./common";
import { lockBrain, type Db } from "./db";

function replacement(value: unknown) {
  if (typeof value === "string" && /^one to five stores$/i.test(value.trim()))
    return {
      fieldId: "fixture:targetLocationCount",
      value: { min: 1, max: 5 },
    };
  if (
    value &&
    typeof value === "object" &&
    "unit" in value &&
    value.unit === "employees" &&
    "min" in value &&
    typeof value.min === "number" &&
    Number.isSafeInteger(value.min) &&
    value.min >= 0 &&
    "max" in value &&
    typeof value.max === "number" &&
    Number.isSafeInteger(value.max) &&
    value.max >= value.min
  )
    return {
      fieldId: "fixture:targetEmployeeCount",
      value: { min: value.min, max: value.max },
    };
  return null;
}

// This is the one migration covered by the approved fixture, with no inference for unitless inputs.
export async function splitCompanySize(
  db: Db,
  brain: string,
  window = { start: "2026-12-01T15:00:00Z", end: "2027-01-01T00:00:00Z" },
) {
  await lockBrain(db, brain);
  const old = await db.query(
    `SELECT k.* FROM knowledge k WHERE k.brain=$1 AND k.type='LegacyAudienceSize'
    AND NOT EXISTS (SELECT 1 FROM size_migrations m WHERE m.brain=k.brain AND m.predecessor=k.id) ORDER BY k.id`,
    [brain],
  );
  for (const row of old.rows) {
    const next = replacement(row.data.value);
    const successor = next ? id() : null;
    if (next)
      await db.query(
        "INSERT INTO knowledge(brain,id,type,data,source_id,approved,visibility) VALUES($1,$2,'AudienceSizeRange',$3,$4,$5,$6)",
        [brain, successor, next, row.source_id, row.approved, row.visibility],
      );
    await db.query(
      "INSERT INTO size_migrations(brain,predecessor,successor,review_reason,migrated_at,legacy_end) VALUES($1,$2,$3,$4,$5,$6)",
      [
        brain,
        row.id,
        successor,
        next ? null : "Unit missing",
        window.start,
        window.end,
      ],
    );
  }
  return (
    await db.query(
      "SELECT predecessor,successor,review_reason FROM size_migrations WHERE brain=$1 ORDER BY predecessor",
      [brain],
    )
  ).rows;
}
