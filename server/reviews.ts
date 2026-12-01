import type { Db } from "./db";
import { action, activeGrants, canPropose } from "./permissions";
import { project, readKnowledge, type Knowledge } from "./knowledge";
import { evidence } from "./ingestion";
import {
  bad,
  digest,
  forbidden,
  HttpError,
  id,
  unavailable,
  type Brain,
  type Grant,
} from "./common";
import { once } from "./receipts";
export { once } from "./receipts";
export async function submit(
  db: Db,
  brain: Brain,
  grant: Grant,
  body: any,
  key: string | null,
) {
  action(grant, "change:propose");
  const data = await readKnowledge(db, brain),
    target = project(data, grant).byId.get(body?.recordId);
  if (!target) throw unavailable();
  if (!canPropose(grant, target.id, body.fieldId)) throw forbidden();
  if (
    target.type !== "OrderEligibility" ||
    target.participation !== "included" ||
    !Array.isArray(body.proposedValue) ||
    body.proposedValue.length !== 1 ||
    !Number.isSafeInteger(body.proposedValue[0]) ||
    body.proposedValue[0] < 1 ||
    typeof body.evidence?.label !== "string" ||
    !body.evidence.label.trim() ||
    typeof body.evidence.excerpt !== "string" ||
    !body.evidence.excerpt.trim()
  )
    throw bad();
  return once(db, brain.id, grant.id, "propose", key, body, async () => {
    if (target.revision !== body.baseRevision)
      throw new HttpError(
        409,
        "stale_revision",
        "The record changed. Review the current revision.",
      );
    const source = await evidence(
        db,
        brain.id,
        body.evidence.label,
        body.evidence.excerpt,
      ),
      proposal = id();
    await db.query(
      `INSERT INTO proposals(brain,id,record_id,field_id,base_revision,base_value,proposed_value,evidence_id,submitted_by,submitter_label,origin_grant)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        brain.id,
        proposal,
        target.id,
        body.fieldId,
        target.revision,
        JSON.stringify(target.minimumGuests),
        JSON.stringify(body.proposedValue),
        source,
        grant.app_id,
        grant.app_name,
        grant.id,
      ],
    );
    return { id: proposal, status: "pending" };
  });
}
function summary(row: any, data: Knowledge, grants: Grant[]) {
  const target = project(data).byId.get(row.record_id);
  const orig = data.records.find((k) => k.id === row.record_id);
  const src = data.sources.find((s) => s.id === row.evidence_id);
  return {
    id: row.id,
    status: row.status,
    recordId: row.record_id,
    fieldId: row.field_id,
    offeringId: orig?.data.offeringId,
    ...(orig?.data.locationId ? { locationId: orig.data.locationId } : {}),
    baseRevision: row.base_revision,
    currentRevision: orig?.revision,
    baseValue: row.base_value,
    currentValue: target?.minimumGuests ?? target?.text ?? null,
    proposedValue: row.proposed_value,
    submittedBy: { id: row.submitted_by, label: row.submitter_label },
    submittedAt: row.submitted_at.toISOString(),
    evidence: {
      id: src.id,
      label: src.label,
      excerpt: src.excerpt,
      visibility: src.restricted ? "reviewer" : "grantable",
    },
    eligibleGrantIds: grants
      .filter((g) => project(data, g).byId.has(row.record_id))
      .map((g) => g.id)
      .sort(),
    decidedBy: row.decision?.decidedBy ?? null,
    decidedAt: row.decision?.decidedAt ?? null,
  };
}
export async function reviews(db: Db, data: Knowledge, grants: Grant[]) {
  const rows = (
    await db.query(
      "SELECT * FROM proposals WHERE brain=$1 ORDER BY submitted_at DESC,id",
      [data.brain.id],
    )
  ).rows;
  return rows.map((r) => summary(r, data, grants));
}
export async function decide(
  db: Db,
  brain: Brain,
  proposal: string,
  body: any,
  key: string | null,
) {
  const row = (
    await db.query(
      "SELECT * FROM proposals WHERE brain=$1 AND id=$2 FOR UPDATE",
      [brain.id, proposal],
    )
  ).rows[0];
  if (!row) throw unavailable();
  if (
    !["approve", "reject"].includes(body?.decision) ||
    !Number.isInteger(body.baseRevision)
  )
    throw bad();
  const data = await readKnowledge(db, brain),
    grants = await activeGrants(db, brain.id);
  const target = summary(row, data, grants);
  if (body.decision === "approve" && row.origin_grant) {
    const submitter = grants.find((g) => g.id === row.origin_grant);
    if (
      !submitter ||
      !canPropose(submitter, row.record_id, row.field_id) ||
      !project(data, submitter).byId.has(row.record_id)
    )
      throw forbidden();
  }
  if (!data.sources.find((s) => s.id === row.evidence_id)?.active)
    throw unavailable();
  return once(
    db,
    brain.id,
    "owner",
    "decision/" + proposal,
    key,
    body,
    async () => {
      if (
        row.status !== "pending" ||
        row.base_revision !== body.baseRevision ||
        (body.decision === "approve" &&
          target.currentRevision !== row.base_revision)
      )
        throw new HttpError(
          409,
          "stale_revision",
          "The record changed. Review the current revision.",
        );
      const release: string[] =
        body.decision === "approve" ? body.releaseToGrantIds : [];
      if (!Array.isArray(release)) throw bad();
      if (
        body.decision === "approve" &&
        digest([...release].sort()) !== digest(target.eligibleGrantIds)
      )
        throw new HttpError(
          409,
          "audience_changed",
          "Refresh the recipient list.",
        );
      let revision = target.currentRevision;
      if (body.decision === "approve") {
        revision++;
        if (row.field_id === "order:minimumGuests") {
          const facts = data.facts.filter(
            (f) => f.rule_id === row.record_id && f.field === "minimum",
          );
          if (facts.length !== 1)
            throw new HttpError(
              409,
              "ambiguous_rule",
              "Review the complete rule.",
            );
          await db.query(
            "UPDATE policy_facts SET value=$3 WHERE brain=$1 AND id=$2",
            [brain.id, facts[0].id, JSON.stringify(row.proposed_value)],
          );
        } else {
          await db.query(
            "UPDATE knowledge SET data=jsonb_set(data,'{text}',$3) WHERE brain=$1 AND id=$2",
            [brain.id, row.record_id, JSON.stringify(row.proposed_value)],
          );
        }
        await db.query(
          "UPDATE knowledge SET revision=$3,source_id=$4 WHERE brain=$1 AND id=$2",
          [brain.id, row.record_id, revision, row.evidence_id],
        );
        await db.query(
          "INSERT INTO record_history(brain,record_id,revision,value,source_id,reviewer) VALUES($1,$2,$3,$4,$5,$6)",
          [
            brain.id,
            row.record_id,
            revision,
            JSON.stringify(row.proposed_value),
            row.evidence_id,
            "Owner",
          ],
        );
        for (const gid of release)
          await db.query("INSERT INTO releases VALUES($1,$2,$3,$4)", [
            brain.id,
            row.record_id,
            revision,
            gid,
          ]);
      }
      const result = {
        id: row.id,
        status: body.decision === "approve" ? "approved" : "rejected",
        recordId: row.record_id,
        revision,
        decidedBy: { id: "owner", label: brain.name + " owner" },
        decidedAt: new Date().toISOString(),
        releaseToGrantIds: release,
      };
      await db.query(
        "UPDATE proposals SET status=$3,decision=$4 WHERE brain=$1 AND id=$2",
        [brain.id, row.id, result.status, result],
      );
      return result;
    },
  );
}
