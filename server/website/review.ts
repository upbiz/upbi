import { resolveTxt } from "node:dns/promises";
import type { Db } from "../db";
import { transaction, lockBrain } from "../db";
import {
  bad,
  forbidden,
  HttpError,
  id,
  profileId,
  secret,
  unavailable,
} from "../common";
import { evidence } from "../ingestion";
import { activeGrants, issue, revoke } from "../permissions";
import { shareEntry } from "../owner-edits";
import { compact } from "./extract";
import { membership, ownerOnly, valueData } from "./store";

export async function challenge(db: Db, brain: string, actor: string) {
  const m = await membership(db, brain, actor);
  if (
    !m.site_key ||
    m.role === "viewer" ||
    m.role === "editor" ||
    (
      await db.query(
        "SELECT 1 FROM website_members WHERE brain=$1 AND role='owner'",
        [brain],
      )
    ).rowCount
  )
    throw forbidden();
  const row = (
    await db.query(
      `UPDATE website_members SET challenge=CASE WHEN challenge_expires>now() THEN challenge ELSE $3 END,
    challenge_expires=CASE WHEN challenge_expires>now() THEN challenge_expires ELSE now()+interval '24 hours' END
    WHERE brain=$1 AND actor=$2 RETURNING challenge`,
      [brain, actor, "upbi-verify=" + secret()],
    )
  ).rows[0];
  return { host: "_upbi." + m.site_key, value: row.challenge };
}
export async function verifyOwner(
  brain: string,
  actor: string,
  resolve = resolveTxt,
) {
  const proof = await transaction(async (db) => {
    await lockBrain(db, brain);
    return challenge(db, brain, actor);
  });
  let records: string[][] = [];
  try {
    records = await resolve(proof.host);
  } catch {
    /* DNS may not have propagated. */
  }
  if (!records.some((parts) => parts.join("") === proof.value))
    throw new HttpError(
      409,
      "verification_pending",
      "The TXT record has not been found yet.",
    );
  await transaction(async (db) => {
    await lockBrain(db, brain);
    const m = await membership(db, brain, actor);
    if (m.role === "owner") return;
    if (
      (
        await db.query(
          "SELECT 1 FROM website_members WHERE brain=$1 AND role='owner'",
          [brain],
        )
      ).rowCount
    )
      throw forbidden();
    const result = await db.query(
      "UPDATE website_members SET role='owner',challenge=NULL,challenge_expires=NULL WHERE brain=$1 AND actor=$2 AND challenge=$3 AND challenge_expires>now()",
      [brain, actor, proof.value],
    );
    if (!result.rowCount) throw forbidden();
  });
}
export async function reviewFinding(
  db: Db,
  brain: string,
  actor: string,
  input: any,
) {
  const m = await membership(db, brain, actor),
    owner = m.role === "owner";
  if (m.role === "viewer") throw forbidden();
  const record = (
    await db.query(
      `SELECT w.*,k.data,k.revision,k.approved,k.visibility,s.active AS source_active
       FROM website_records w JOIN knowledge k ON k.brain=w.brain AND k.id=w.id
       JOIN sources s ON s.brain=k.brain AND s.id=k.source_id
    WHERE w.brain=$1 AND w.id=$2`,
      [brain, input.recordId],
    )
  ).rows[0];
  if (!record) throw unavailable();
  if (
    m.role === "editor" &&
    (record.visibility === "private" || !record.source_active)
  )
    throw unavailable();
  if (
    !owner &&
    !(m.role === "editor" && record.approved) &&
    !["company", "contact"].includes(record.natural_key) &&
    !(
      await db.query(
        `SELECT 1 FROM website_findings f JOIN sources s ON s.brain=f.brain AND s.id=f.source_id AND s.active
         WHERE f.brain=$1 AND f.record_id=$2 AND (f.actor IS NULL OR f.actor=$3) LIMIT 1`,
        [brain, record.id, actor],
      )
    ).rowCount
  )
    throw unavailable();
  if (input.action === "defer") {
    ownerOnly(m);
    if (record.natural_key !== "contact") throw bad();
    await db.query(
      "UPDATE website_brains SET gap_deferred=true WHERE brain=$1",
      [brain],
    );
    return;
  }
  const proposal = input.findingId
    ? (
        await db.query(
          `SELECT f.*,s.active FROM website_findings f JOIN sources s ON s.brain=f.brain AND s.id=f.source_id
     WHERE f.brain=$1 AND f.record_id=$2 AND f.id=$3`,
          [brain, record.id, input.findingId],
        )
      ).rows[0]
    : null;
  if (input.findingId && (!owner || !proposal?.active)) throw unavailable();
  if (input.action === "dismiss") {
    ownerOnly(m);
    if (!proposal) throw bad();
    await db.query(
      "UPDATE website_findings SET status='dismissed' WHERE brain=$1 AND id=$2",
      [brain, proposal.id],
    );
    return;
  }
  if (!["suggest", "approve"].includes(input.action)) throw bad();
  if (input.action === "approve") {
    ownerOnly(m);
    if (record.visibility === "private" && (input.grantIds?.length ?? 0) > 0)
      throw forbidden();
    if (input.revision !== record.revision)
      throw new HttpError(
        409,
        "stale_revision",
        "The record changed. Review its current value.",
      );
    if (proposal && proposal.status !== "pending")
      throw new HttpError(
        409,
        "already_reviewed",
        "This suggestion has already been reviewed.",
      );
    if (
      proposal?.connector_base_revision != null &&
      proposal.connector_base_revision !== record.revision
    )
      throw new HttpError(
        409,
        "stale_revision",
        "The record changed after import. Review the current value and propose a fresh correction.",
      );
  }
  let value: string, source: string, finding: string;
  if (proposal) {
    value = proposal.value;
    source = proposal.source_id;
    finding = proposal.id;
  } else {
    value = compact(input.value, 550);
    const label = compact(input.source, 110),
      excerpt = compact(input.excerpt, 2300);
    if (!value || !label || !excerpt)
      throw new HttpError(
        400,
        "missing_source",
        "Enter the value, a source name and an excerpt.",
      );
    source = await evidence(db, brain, label, excerpt);
    finding = id();
    await db.query(
      "INSERT INTO website_findings(brain,id,record_id,source_id,actor,value,status) VALUES($1,$2,$3,$4,$5,$6,'pending')",
      [brain, finding, record.id, source, actor, value],
    );
  }
  if (input.action === "suggest") return;
  const revision = record.revision + 1;
  await db.query(
    "UPDATE knowledge SET data=$3,source_id=$4,approved=true,revision=$5 WHERE brain=$1 AND id=$2",
    [brain, record.id, valueData(record.kind, value, brain), source, revision],
  );
  await db.query(
    "UPDATE website_findings SET status='accepted' WHERE brain=$1 AND id=$2",
    [brain, finding],
  );
  await db.query(
    "INSERT INTO record_history(brain,record_id,revision,value,source_id,reviewer) VALUES($1,$2,$3,$4,$5,$6)",
    [
      brain,
      record.id,
      revision,
      JSON.stringify(value),
      source,
      m.site_key ? "Verified owner" : "Workspace owner",
    ],
  );
  if (record.kind === "Company")
    await db.query("UPDATE brains SET name=$2 WHERE id=$1", [brain, value]);
  if (record.natural_key === "contact")
    await db.query(
      "UPDATE website_brains SET gap_deferred=false WHERE brain=$1",
      [brain],
    );
  const active = await activeGrants(db, brain);
  const recipients = input.grantIds ?? [];
  if (
    !Array.isArray(recipients) ||
    new Set(recipients).size !== recipients.length ||
    recipients.some((g) => !active.some((a) => a.id === g))
  )
    throw bad();
  if (record.visibility === "private") return;
  if (record.kind === "Fact" || record.kind === "ICP")
    await shareEntry(
      db,
      { id: brain, name: m.name, issuer: m.issuer },
      record.id,
      { revision, grantIds: recipients },
    );
  else
    for (const grant of active.filter(
      (g) =>
        g.scope.readRecordIds.includes(record.id) && recipients.includes(g.id),
    ))
      await db.query(
        "INSERT INTO releases VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [brain, record.id, revision, grant.id],
      );
}
export async function giveAccess(
  db: Db,
  brain: string,
  actor: string,
  input: any,
) {
  const m = await membership(db, brain, actor);
  ownerOnly(m);
  if (
    !Array.isArray(input.recordIds) ||
    !input.recordIds.includes(brain) ||
    !input.recordIds.every((r: unknown) => typeof r === "string") ||
    ![7, 14, 30].includes(input.days)
  )
    throw bad();
  const rows = (
    await db.query(
      `SELECT k.id,k.revision FROM website_records w JOIN knowledge k ON k.brain=w.brain AND k.id=w.id
    WHERE w.brain=$1 AND k.id=ANY($2::text[]) AND k.approved AND k.visibility='grantable'`,
      [brain, input.recordIds],
    )
  ).rows;
  if (rows.length !== input.recordIds.length)
    throw new HttpError(
      409,
      "review_first",
      "Confirm the company and the selected facts before sharing.",
    );
  const grants = (await activeGrants(db, brain)).filter(
    (g) => g.app_id === "reference-support",
  );
  const result = await issue(
    db,
    { id: brain, issuer: m.issuer, name: m.name },
    {
      appId: "reference-support",
      principalId: "support-client",
      profile: profileId,
      expiresAt: new Date(Date.now() + input.days * 86400_000).toISOString(),
      actions: ["context:read"],
      readRecordIds: input.recordIds,
      citationSourceIds: [],
      releaseOnIssue: rows.map((r) => ({
        recordId: r.id,
        revision: r.revision,
      })),
      proposalTargets: [],
    },
    "Support",
  );
  for (const old of grants) await revoke(db, brain, old.id);
  return result;
}
