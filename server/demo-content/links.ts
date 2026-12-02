import { actorForUser } from "../auth/settings";
import { hash, HttpError, id, secret, unavailable } from "../common";
import { transaction, type Db } from "../db";
import { audit } from "../site-access";
import { evidence } from "../ingestion";
import { ensureRecord, startCompany } from "../website/store";
import { saveItem } from "../items";
import { inspectedFields, type DemoDefinition } from "@/ui/demo-schema";
import { listDemoEdits, requireDemoAdmin } from ".";

type Admin = Parameters<typeof requireDemoAdmin>[1];
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
export async function createDemoLink(
  db: Db,
  user: Admin,
  demoId: string,
  origin: string,
  revision?: number,
) {
  const draft = (await listDemoEdits(db, user)).find(
    (item) => item.demo.id === demoId,
  );
  if (!draft) throw unavailable();
  if (revision !== undefined && draft.revision !== revision)
    throw new HttpError(
      409,
      "demo_conflict",
      "Reload the editor before sharing this draft.",
    );
  const { demo } = draft;
  const token = secret();
  await db.query(
    "INSERT INTO demo_share_links(token_hash,id,demo_id,snapshot,issuer,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '30 days')",
    [hash(token), id(), demoId, JSON.stringify(demo), user.id],
  );
  await audit(db, user.id, "create unlisted demo link", demoId);
  return new URL("/demo-invite/" + token, origin).href;
}
export async function activeDemoLinks(db: Db, user: Admin, demoId: string) {
  await requireDemoAdmin(db, user);
  return (
    await db.query<{ id: string; expires: Date }>(
      `SELECT l.id,l.expires_at AS expires FROM demo_share_links l
     WHERE demo_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY expires_at DESC LIMIT 25`,
      [demoId],
    )
  ).rows;
}
export async function revokeDemoLink(db: Db, user: Admin, linkId: string) {
  await requireDemoAdmin(db, user);
  const result = await db.query(
    "UPDATE demo_share_links SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING demo_id",
    [linkId],
  );
  if (!result.rowCount) throw unavailable();
  await audit(db, user.id, "revoke unlisted demo link", result.rows[0].demo_id);
}
async function link(db: Db, token: string, write = false) {
  if (!tokenFormat.test(token)) throw unavailable();
  const result = await db.query<{ snapshot: DemoDefinition }>(
    "SELECT snapshot FROM demo_share_links WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()" +
      (write ? " FOR UPDATE" : ""),
    [hash(token)],
  );
  if (!result.rowCount) throw unavailable();
  return result.rows[0].snapshot;
}
export function sharedDemo(token: string) {
  return transaction((db) => link(db, token), true);
}
export async function acceptDemo(
  db: Db,
  token: string,
  user: Admin,
  origin: string,
) {
  if (!user.emailVerified)
    throw new HttpError(
      403,
      "verify_email",
      "Verify your email before accepting a demo.",
    );
  const snapshot = await link(db, token, true);
  const tokenHash = hash(token);
  const prior = await db.query<{ brain: string }>(
    "SELECT brain FROM demo_acceptances WHERE token_hash=$1 AND user_id=$2",
    [tokenHash, user.id],
  );
  if (prior.rows.length) return prior.rows[0].brain;
  const actor = actorForUser(user.id);
  const brain = await startCompany(db, origin, actor, { name: snapshot.name });
  const fields = inspectedFields(snapshot);
  for (const [index, source] of snapshot.sources.entries()) {
    const sourceFields = fields.filter((field) => field.source === index);
    const label = source.title + (source.url ? " · " + source.url : "");
    if (!sourceFields.length) continue;
    for (const field of sourceFields) {
      const sourceId = await evidence(
        db,
        brain,
        label,
        source.excerpt ?? field.value,
      );
      const record = await ensureRecord(
        db,
        brain,
        "demo:" + field.id,
        "Fact",
        field.label,
        field.value,
        sourceId,
      );
      await db.query(
        "INSERT INTO website_findings(brain,id,record_id,source_id,actor,value,status) VALUES($1,$2,$3,$4,$5,$6,'pending')",
        [brain, id(), record, sourceId, actor, field.value],
      );
    }
  }
  if (snapshot.scenario.skill) {
    const skill = snapshot.scenario.skill;
    await saveItem(
      db,
      { brain, actor },
      {
        kind: "skill",
        title: skill.title,
        source: "Shared demo · owner review required",
        value:
          "---\nname: imported-demo-skill\ndescription: " +
          JSON.stringify(skill.title) +
          "\n---\n\n" +
          skill.steps.map((step, index) => index + 1 + ". " + step).join("\n"),
      },
    );
  }
  await db.query("INSERT INTO demo_acceptances VALUES($1,$2,$3)", [
    tokenHash,
    user.id,
    brain,
  ]);
  await audit(db, user.id, "accept demo into workspace", brain);
  return brain;
}
