import type { Db } from "../server/db";
import { evidence } from "../server/ingestion";
import { id } from "../server/common";
import examples from "../docs/contract/examples/evolution.json";

// Only used to install the dated source material in an isolated acceptance workspace.
export async function installEvolutionFixtures(db: Db, brain: string) {
  const { finance, split } = examples;
  const sourceIds = [];
  for (const source of finance.sources)
    sourceIds.push(
      await evidence(
        db,
        brain,
        source.label,
        "October net sales, USD (dated close fixture).",
        false,
      ),
    );
  const metric = id();
  const current = finance.current.response;
  await db.query(
    "INSERT INTO knowledge(brain,id,type,data,revision,source_id) VALUES($1,$2,'FinancialMetric',$3,2,$4)",
    [
      brain,
      metric,
      { fieldId: current.fieldId, period: current.period },
      sourceIds[1],
    ],
  );
  for (const [i, r] of [finance.earlier.response, current].entries())
    await db.query(
      "INSERT INTO record_history(brain,record_id,revision,value,source_id,reviewer,recorded_at) VALUES($1,$2,$3,$4,$5,'Bookkeeper',$6)",
      [brain, metric, r.revision, r.value, sourceIds[i], r.recordedAt],
    );
  const old = [];
  for (const r of split.legacyDirectReads.map((e) => e.beforeMigration)) {
    const key = id(),
      source = await evidence(
        db,
        brain,
        "Audience survey (fixture)",
        JSON.stringify(r.value),
        false,
      );
    await db.query(
      "INSERT INTO knowledge(brain,id,type,data,source_id) VALUES($1,$2,'LegacyAudienceSize',$3,$4)",
      [brain, key, { fieldId: r.fieldId, value: r.value }, source],
    );
    old.push({ id: key, source, value: r.value });
  }
  return { metric, sourceIds, old };
}
