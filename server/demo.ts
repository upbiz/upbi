import type { Db } from "./db";
import { hash, id, secret, type Brain, type Scope } from "./common";
import { issue } from "./permissions";
import { evidence, chamberFixture } from "./ingestion";
import promoFixture from "../docs/contract/examples/daybreak-promotions.json";
import supportFixture from "../docs/contract/examples/daybreak-support.json";
import juniperPromo from "../docs/contract/examples/juniper-promotions.json";
import juniperSupport from "../docs/contract/examples/juniper-support.json";
import scopes from "../docs/contract/examples/grant-previews.json";

export async function createDemo(
  db: Db,
  origin: string,
  kind: "daybreak" | "juniper" = "daybreak",
) {
  const promo = kind === "daybreak" ? promoFixture : juniperPromo,
    support = kind === "daybreak" ? supportFixture : juniperSupport;
  const grantTemplates = scopes.filter(
    (g) => g.businessId === promo.business.id,
  );
  const ownerToken = secret();
  const identifiers = new Map<string, string>();
  function mapped(key: string) {
    if (!identifiers.has(key)) identifiers.set(key, id());
    return identifiers.get(key)!;
  }
  const brain: Brain = {
    id: mapped(promo.business.id),
    issuer: origin,
    name: promo.business.name,
  };
  await db.query(
    "INSERT INTO brains(id,issuer,name,owner_hash) VALUES ($1,$2,$3,$4)",
    [brain.id, origin, brain.name, hash(ownerToken)],
  );
  const catalog = await evidence(
    db,
    brain.id,
    "Owner catalog (fixture)",
    "Owner-confirmed offering, location and brief records.",
    false,
  );
  const guide = await evidence(
    db,
    brain.id,
    "Owner pickup guide (fixture)",
    support.entries[0].body,
  );
  const kitchen = await evidence(
    db,
    brain.id,
    "Original catering sheet",
    "Approved minimum for group orders.",
    kind === "daybreak",
  );
  const selected = promo.rules.find((r) => r.participation === "included")!;
  const records = [
    promo.business,
    ...promo.offerings,
    ...promo.locations,
    ...promo.rules,
    ...promo.audiences,
    ...promo.approvedCopy,
    ...support.entries,
  ];
  for (const r of records) {
    const raw = r as Record<string, any>;
    const key = mapped(r.id),
      data: Record<string, unknown> = {};
    if (raw.name) data.name = raw.name;
    if (raw.offeringId) data.offeringId = mapped(raw.offeringId);
    if (raw.locationId) data.locationId = mapped(raw.locationId);
    if (raw.text) data.text = raw.text;
    if (raw.about) {
      data.about = raw.about.map(mapped).sort();
      data.body = raw.body;
      data.condition = raw.condition;
    }
    const source =
      raw.type === "KnowledgeEntry"
        ? guide
        : r.id === selected.id
          ? kitchen
          : catalog;
    await db.query(
      "INSERT INTO knowledge(brain,id,type,data,source_id) VALUES ($1,$2,$3,$4,$5)",
      [brain.id, key, r.type, data, source],
    );
    if (raw.type === "Audience")
      await db.query(
        "INSERT INTO record_history(brain,record_id,revision,value,source_id,reviewer) VALUES($1,$2,1,$3,$4,'Owner')",
        [brain.id, key, JSON.stringify(raw.text), source],
      );
    if (raw.type === "OrderEligibility") {
      await db.query(
        "INSERT INTO policy_facts(brain,rule_id,id,field,value) VALUES($1,$2,$3,'participation',$4)",
        [brain.id, key, id(), JSON.stringify(raw.participation)],
      );
      if (raw.participation === "included")
        await db.query(
          "INSERT INTO policy_facts(brain,rule_id,id,field,value) VALUES($1,$2,$3,'minimum',$4)",
          [brain.id, key, id(), JSON.stringify(raw.minimumGuests)],
        );
      await db.query(
        "INSERT INTO record_history(brain,record_id,revision,value,source_id,reviewer) VALUES ($1,$2,1,$3,$4,$5)",
        [brain.id, key, JSON.stringify(raw.minimumGuests), source, "Owner"],
      );
    }
  }
  const note = await evidence(
    db,
    brain.id,
    "Catering desk note",
    "Owner margin adjustment worksheet.",
  );
  await db.query("INSERT INTO record_notes VALUES($1,$2,$3)", [
    brain.id,
    mapped(selected.id),
    note,
  ]);
  const connected: Record<string, { id: string; token: string }> = {};
  for (const template of grantTemplates) {
    const scope: Scope = {
      appId: template.appId,
      principalId: mapped(template.principalId),
      profile: template.profile,
      expiresAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
      actions: template.actions,
      readRecordIds: template.readRecordIds.map(mapped).sort(),
      citationSourceIds: [],
      releaseOnIssue: template.releaseOnIssue.map((r) => ({
        ...r,
        recordId: mapped(r.recordId),
      })),
      proposalTargets: template.proposalTargets.map((t) => ({
        ...t,
        recordId: mapped(t.recordId),
      })),
    };
    const { grant, credential } = await issue(
      db,
      brain,
      scope,
      template.appName,
    );
    connected[template.appName.toLowerCase()] = {
      id: grant.id,
      token: credential,
    };
  }
  if (kind === "daybreak")
    await chamberFixture(
      db,
      brain.id,
      mapped(promo.audiences[0].id),
      "member-survey-2026-11",
    );
  const guestCount = kind === "daybreak" ? 10 : 8;
  const pickupAt =
    kind === "daybreak" ? "2026-12-02T13:45:00Z" : "2026-12-02T12:45:00Z";
  await db.query("INSERT INTO demo_orders VALUES($1,$2,$3)", [
    brain.id,
    guestCount,
    pickupAt,
  ]);
  return {
    brain,
    ownerToken,
    connected,
    order: {
      offeringId: mapped(selected.offeringId),
      locationId: mapped(selected.locationId),
      guestCount,
      pickupAt,
    },
  };
}
