import type { Db } from "./db";
import { canReadRevision, canCite } from "./record-access";
import { profileId, type Brain, type Grant, type Item } from "./common";

export async function readKnowledge(db: Db, brain: Brain) {
  const records = (
    await db.query("SELECT * FROM knowledge WHERE brain=$1 ORDER BY id", [
      brain.id,
    ])
  ).rows;
  const sources = (
    await db.query("SELECT * FROM sources WHERE brain=$1 ORDER BY id", [
      brain.id,
    ])
  ).rows;
  const facts = (
    await db.query("SELECT * FROM policy_facts WHERE brain=$1 ORDER BY id", [
      brain.id,
    ])
  ).rows;
  const releases = (
    await db.query("SELECT * FROM releases WHERE brain=$1", [brain.id])
  ).rows;
  const notes = (
    await db.query(
      "SELECT record_id,source_id FROM record_notes WHERE brain=$1",
      [brain.id],
    )
  ).rows;
  return { brain, records, sources, facts, releases, notes };
}
export type Knowledge = Awaited<ReturnType<typeof readKnowledge>>;
export function project(data: Knowledge, grant?: Grant, preview = false) {
  const byId = new Map<string, Item>();
  const { brain, records, sources, facts } = data;
  const allowed = new Set(grant?.scope.readRecordIds);
  function readable(record: (typeof records)[number], key = record.id) {
    const source = sources.find((s) => s.id === record.source_id);
    return canReadRevision(
      {
        id: record.id,
        revision: record.revision,
        approved: record.approved,
        visibility: record.visibility,
      },
      source && { active: source.active, restricted: source.restricted },
      data.releases as import("./record-access").Release[],
      grant,
      key,
      preview,
    );
  }
  const wire = (r: (typeof records)[number]): Item => ({
    id: r.id,
    type: r.type,
    revision: r.revision,
    ...r.data,
  });
  for (const r of records.filter((r) =>
    ["Organization", "Product", "Service", "Place"].includes(r.type),
  )) {
    if (readable(r) && (r.type === "Organization" || r.data.name))
      byId.set(r.id, wire(r));
  }
  const policies = records.filter(
    (r) => r.type === "OrderEligibility" && r.approved,
  );
  for (const r of policies) {
    const { offeringId, locationId } = r.data;
    if (!byId.has(offeringId) || !byId.has(locationId)) continue;
    const parts = facts.filter((p) => p.rule_id === r.id);
    for (const fact of parts.filter((p) => p.field === "minimum")) {
      if (readable(r, fact.id))
        byId.set(fact.id, {
          id: fact.id,
          type: "MinimumAssertion",
          revision: r.revision,
          fieldId: "order:minimumGuests",
          offeringId,
          locationId,
          value: fact.value,
        });
    }
    if (
      !readable(r) ||
      policies.filter(
        (s) =>
          s.data.offeringId === offeringId && s.data.locationId === locationId,
      ).length !== 1
    )
      continue;
    const participation = parts.filter((p) => p.field === "participation");
    const flags = new Set(participation.map((p) => p.value));
    if (
      flags.size !== 1 ||
      participation.some((p) => p.scoped && grant && !allowed.has(p.id))
    )
      continue;
    const [flag] = flags;
    if (flag !== "included" && flag !== "excluded") continue;
    const bounds = parts.filter((p) => p.field === "minimum");
    if (
      flag === "included" &&
      bounds.some((p) => p.scoped && grant && !allowed.has(p.id))
    )
      continue;
    const minimumGuests =
      flag === "excluded"
        ? []
        : bounds.flatMap((p) => p.value).sort((a, b) => a - b);
    byId.set(r.id, { ...wire(r), participation: flag, minimumGuests });
  }
  for (const r of records.filter((r) =>
    ["Audience", "ApprovedCopy", "KnowledgeEntry"].includes(r.type),
  )) {
    const deps: string[] =
      r.type === "KnowledgeEntry" ? r.data.about : [r.data.offeringId];
    if (readable(r) && deps.every((k) => byId.has(k))) byId.set(r.id, wire(r));
  }
  for (const s of sources) {
    if (
      canCite({ id: s.id, active: s.active, restricted: s.restricted }, grant)
    )
      byId.set(s.id, {
        id: s.id,
        type: "Evidence",
        revision: 1,
        label: s.label,
        excerpt: s.excerpt,
      });
  }
  const ofType = (...types: string[]) =>
    [...byId.values()]
      .filter((r) => types.includes(r.type))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  const context = {
    profile: profileId,
    issuer: brain.issuer,
    business: byId.get(brain.id),
    offerings: ofType("Product", "Service"),
    locations: ofType("Place"),
    rules: ofType("OrderEligibility"),
    audiences: ofType("Audience"),
    approvedCopy: ofType("ApprovedCopy"),
    entries: ofType("KnowledgeEntry"),
  };
  return { byId, context };
}
export function searchRecords(records: Map<string, Item>, query: string) {
  const q = query.trim().toLowerCase();
  return [...records.values()]
    .filter((r) =>
      [r.name, r.body, r.text, r.label, r.excerpt, r.fieldId].some(
        (v) => typeof v === "string" && v.toLowerCase().includes(q),
      ),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}
export function evidenceFor(
  data: Knowledge,
  recordId: string,
  visible: Map<string, Item>,
) {
  const record = data.records.find((r) => r.id === recordId);
  return [
    record?.source_id,
    ...data.notes
      .filter((n) => n.record_id === recordId)
      .map((n) => n.source_id),
  ]
    .map((k) => visible.get(k))
    .filter(Boolean);
}
