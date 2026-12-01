import {
  bad,
  forbidden,
  HttpError,
  type Brain,
  profileId,
  unavailable,
} from "./common";
import type { Db } from "./db";
import { activeGrants } from "./permissions";
import { readKnowledge, project } from "./knowledge";

export async function presentCard(db: Db, brain: Brain, id: string, body: any) {
  if (
    typeof body?.title !== "string" ||
    !body.title.trim() ||
    body.title.trim().length > 70 ||
    typeof body.collection !== "string" ||
    !body.collection.trim() ||
    body.collection.trim().length > 60
  )
    throw bad();
  const record = project(await readKnowledge(db, brain)).byId.get(id);
  if (record?.type !== "OrderEligibility") throw unavailable();
  const title = body.title.trim(),
    collection = body.collection.trim();
  await db.query(
    `INSERT INTO card_presentation(brain,record_id,title,collection) VALUES($1,$2,$3,$4)
    ON CONFLICT (brain,record_id) DO UPDATE SET title=EXCLUDED.title,collection=EXCLUDED.collection`,
    [brain.id, id, title, collection],
  );
  return { recordId: id, title, collection };
}

export async function shareEntry(db: Db, brain: Brain, id: string, body: any) {
  if (
    !Array.isArray(body?.grantIds) ||
    !body.grantIds.every((v: unknown) => typeof v === "string") ||
    new Set(body.grantIds).size !== body.grantIds.length ||
    !Number.isInteger(body.revision)
  )
    throw bad();
  const data = await readKnowledge(db, brain);
  const entry = data.records.find(
    (k) => k.id === id && k.type === "KnowledgeEntry",
  );
  if (!entry) throw unavailable();
  if (
    !entry.approved ||
    entry.visibility !== "grantable" ||
    !data.sources.find((s) => s.id === entry.source_id)?.active
  )
    throw forbidden();
  if (entry.revision !== body.revision)
    throw new HttpError(409, "stale_revision", "Review the current revision.");
  const eligible = (await activeGrants(db, brain.id)).filter(
    (g) =>
      g.scope.profile === profileId && g.scope.actions.includes("context:read"),
  );
  for (const gid of body.grantIds) {
    const g = eligible.find((grant) => grant.id === gid);
    if (
      !g ||
      !entry.data.about.every((ref: string) => project(data, g).byId.has(ref))
    )
      throw forbidden();
  }
  for (const g of eligible) {
    const granted = body.grantIds.includes(g.id);
    const ids = g.scope.readRecordIds.filter((k) => k !== id);
    if (granted) ids.push(id);
    if (granted || ids.length !== g.scope.readRecordIds.length) {
      await db.query(
        "UPDATE grants SET scope=jsonb_set(scope,'{readRecordIds}',$3::jsonb) WHERE brain=$1 AND id=$2",
        [brain.id, g.id, JSON.stringify(ids.sort())],
      );
      if (granted)
        await db.query(
          "INSERT INTO releases VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [brain.id, id, entry.revision, g.id],
        );
      else
        await db.query(
          "DELETE FROM releases WHERE brain=$1 AND record_id=$2 AND grant_id=$3",
          [brain.id, id, g.id],
        );
    }
  }
  return { recordId: id, revision: entry.revision, grantIds: body.grantIds };
}
