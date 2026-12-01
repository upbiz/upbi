import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { pool, transaction } from "../server/db";
import { profileId, type Scope } from "../server/common";
import { chamberFixture } from "../server/ingestion";
import { splitCompanySize } from "../server/size-migration";
import { installEvolutionFixtures } from "../scripts/evolution-fixture";
import { support } from "../clients/support";
import { promotions } from "../clients/promotions";

const base = process.env.UPBI_BASE_URL!;
const checks: { check: string; observed: unknown }[] = [];
function passed(check: string, observed: unknown) {
  checks.push({ check, observed });
  console.log("PASS " + check);
}
async function json(res: Response, status = 200) {
  const body = await res.json();
  assert.equal(res.status, status, JSON.stringify(body));
  return body;
}
async function start(business: string) {
  const res = await fetch(base + "/demo/start?business=" + business, {
    method: "POST",
    headers: { Origin: base },
    redirect: "manual",
  });
  assert.equal(res.status, 303, await res.text());
  const cookies = Object.fromEntries(
    res.headers.getSetCookie().map((v) => v.split(";")[0].split("=")),
  );
  const owner = (path: string, body?: unknown) =>
    fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: "upbi_owner=" + cookies.upbi_owner,
        Origin: base,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  return {
    owner,
    p: promotions(base, cookies.upbi_promotions),
    s: support(base, cookies.upbi_support),
    cookies,
  };
}
const get = (token: string, path: string) =>
  fetch(base + "/api/v1/" + path, {
    headers: { Authorization: "Bearer " + token },
  });
const read = (token: string, id: string, profile: string, at?: string) =>
  get(
    token,
    "records/" +
      id +
      "?" +
      new URLSearchParams({ profile, ...(at ? { knownAt: at } : {}) }),
  );
const query = "?profile=" + profileId;
type Session = Awaited<ReturnType<typeof start>>;
async function grant(a: Session, scope: Scope) {
  const preview = await json(
    await a.owner("/api/v1/owner/grants/preview", scope),
  );
  assert.deepEqual(preview.requested, scope);
  const issued = await json(await a.owner("/api/v1/owner/grants", scope), 201);
  assert.ok(issued.credential);
  return { id: issued.grant.id as string, token: issued.credential as string };
}
function fixtureScope(
  profile: string,
  records: string[],
  sources: string[],
  history = false,
): Scope {
  return {
    appId: "reader-" + randomUUID(),
    principalId: randomUUID(),
    profile,
    expiresAt: new Date(Date.now() + 3 * 86400_000).toISOString(),
    actions: history ? ["record:read", "history:read"] : ["record:read"],
    readRecordIds: records,
    citationSourceIds: sources,
    releaseOnIssue: [],
    proposalTargets: [],
  };
}
async function exercise() {
  const a = await start("daybreak"),
    view = await a.p.read(),
    brain = view.business.id;
  const work = () => a.owner("/demo/workspace").then((r) => json(r));
  const w = await work(),
    rule = view.rules.find((r) => r.participation === "included")!;
  const order = {
    offeringId: rule.offeringId,
    locationId: rule.locationId,
    guestCount: 10,
    pickupAt: "2026-12-02T13:45:00Z",
  };
  const before = await Promise.all([a.p.run(order), a.s.run(order)]);
  const moved = await json(
    await a.owner("/api/v1/owner/records/" + rule.id + "/presentation", {
      title: "Group order minimum",
      collection: "Order desk",
    }),
  );
  assert.equal(moved.recordId, rule.id);
  assert.equal((await work()).display[0].collection, "Order desk");
  assert.deepEqual(await Promise.all([a.p.run(order), a.s.run(order)]), before);
  assert.deepEqual(await a.p.read(), view);
  passed("Presentation change", {
    from: "Catering / Order eligibility",
    to: "Order desk / Group order minimum",
    sameId: true,
    sameResponses: true,
    sameProfile: true,
  });

  const chamber = w.reviews.find((r: any) => r.fieldId === "brief:audience");
  const pGrant = w.grants.find((g: any) => g.appName === "Promotions"),
    sGrant = w.grants.find((g: any) => g.appName === "Support");
  assert.deepEqual(chamber.eligibleGrantIds, [pGrant.id]);
  const replay = await transaction((db) =>
    chamberFixture(db, brain, chamber.recordId, "member-survey-2026-11"),
  );
  assert.equal(replay.id, chamber.id);
  assert.equal(
    (await work()).reviews.filter((r: any) => r.fieldId === "brief:audience")
      .length,
    1,
  );
  assert.deepEqual((await a.p.run(order)).audience, ["Team organizers"]);
  const approve = {
    decision: "approve",
    baseRevision: 1,
    releaseToGrantIds: [pGrant.id],
  };
  assert.equal(
    (
      await a.owner("/api/v1/owner/reviews/" + chamber.id + "/decision", {
        ...approve,
        releaseToGrantIds: [pGrant.id, sGrant.id],
      })
    ).status,
    409,
  );
  await json(
    await a.owner("/api/v1/owner/reviews/" + chamber.id + "/decision", approve),
  );
  assert.deepEqual((await a.p.run(order)).audience, [
    "Office managers organizing team breakfasts",
  ]);
  assert.equal(
    (await read(a.cookies.upbi_support, chamber.recordId, profileId)).status,
    404,
  );
  for (const token of [a.cookies.upbi_promotions, a.cookies.upbi_support]) {
    assert.equal(
      (await read(token, chamber.evidence.id, profileId)).status,
      404,
    );
    assert.deepEqual(
      (await json(await get(token, "search" + query + "&q=worksheet"))).items,
      [],
    );
  }
  assert.deepEqual(
    (
      await json(
        await get(
          a.cookies.upbi_promotions,
          "records/" +
            chamber.recordId +
            "/related" +
            query +
            "&relation=evidence:supportedBy&direction=out",
        ),
      )
    ).items,
    [],
  );
  assert.deepEqual(
    (
      await json(
        await get(
          a.cookies.upbi_support,
          "search" + query + "&q=office%20managers",
        ),
      )
    ).items,
    [],
  );
  const history = (
    await json(
      await a.owner("/api/v1/owner/records/" + chamber.recordId + "/history"),
    )
  ).items;
  assert.equal(history.length, 2);
  assert.equal(history[1].sourceLabel, chamber.evidence.label);
  assert.equal((await work()).grants.length, 2);
  passed("Chamber proposal and audience", {
    base: chamber.baseValue,
    approved: chamber.proposedValue,
    existingRecord: true,
    recipient: ["Promotions"],
    partnerReadGrant: false,
    replayedOnce: true,
    privateEvidence: true,
  });

  const j = await start("juniper"),
    jw = await json(await j.owner("/demo/workspace")),
    jv = await j.p.read();
  assert.equal(jv.locations.length, 1);
  assert.equal(jw.order.guestCount, 8);
  const jo = {
    offeringId: jv.offerings[0].id,
    locationId: jv.locations[0].id,
    guestCount: 8,
    pickupAt: jw.order.pickupAt,
  };
  const jr = await Promise.all([j.p.run(jo), j.s.run(jo)]);
  assert.ok(jr.every((r) => r.eligibility === "eligible"));
  assert.equal(
    (await j.s.run({ ...jo, pickupAt: "2026-12-02T13:00:00Z" })).pickup.mode,
    "omit",
  );
  assert.equal(
    (await j.s.run({ ...jo, pickupAt: "2026-12-02T12:59:59Z" })).pickup.mode,
    "apply",
  );
  assert.equal(
    (await j.s.run({ ...jo, guestCount: 7 })).eligibility,
    "ineligible",
  );
  const jg = jw.grants.find((g: any) => g.appName === "Support");
  const add = (visibility: string, reviewStatus: string) =>
    j.owner("/api/v1/owner/entries", {
      body: "Bring a labeled return crate for reusable carriers.",
      source: {
        label: "Packing desk",
        excerpt: "Return carriers in a labeled crate (fixture).",
      },
      visibility,
      reviewStatus,
      about: [jo.offeringId, jo.locationId],
    });
  const entry = await json(await add("grantable", "approved"), 201);
  const share = (id: string) =>
    j.owner("/api/v1/owner/entries/" + id + "/sharing", {
      revision: 1,
      grantIds: [jg.id],
    });
  for (const token of [j.cookies.upbi_promotions, j.cookies.upbi_support])
    assert.equal((await read(token, entry.id, profileId)).status, 404);
  await json(await share(entry.id));
  const linked = (t: string) =>
    get(
      t,
      "records/" +
        jo.offeringId +
        "/related" +
        query +
        "&relation=entry:about&direction=in",
    ).then((r) => json(r));
  assert.ok(
    (await linked(j.cookies.upbi_support)).items.some(
      (e: any) => e.id === entry.id,
    ),
  );
  assert.ok(
    !(await linked(j.cookies.upbi_promotions)).items.some(
      (e: any) => e.id === entry.id,
    ),
  );
  assert.equal(
    (await json(await read(j.cookies.upbi_support, entry.id, profileId))).body,
    entry.body,
  );
  assert.deepEqual(
    (
      await json(
        await get(j.cookies.upbi_promotions, "search" + query + "&q=crate"),
      )
    ).items,
    [],
  );
  assert.equal((await j.s.run(jo)).pickup.mode, "apply");
  for (const [visibility, status] of [
    ["private", "approved"],
    ["grantable", "pending"],
  ]) {
    const hidden = await json(await add(visibility, status), 201);
    assert.equal((await share(hidden.id)).status, 403);
    for (const token of [j.cookies.upbi_promotions, j.cookies.upbi_support]) {
      assert.equal((await read(token, hidden.id, profileId)).status, 404);
      assert.equal(
        (await read(token, hidden.sourceIds[0], profileId)).status,
        404,
      );
      assert.ok(
        !(await linked(token)).items.some((i: any) => i.id === hidden.id),
      );
      assert.ok(
        !(
          await json(await get(token, "search" + query + "&q=crate"))
        ).items.some((i: any) => i.id === hidden.id),
      );
    }
  }
  passed("Juniper consent, eligibility and new entry", {
    offering: jv.offerings[0].name,
    location: jv.locations[0].name,
    guests: 8,
    both: "eligible",
    cutoff: "07:00 America/Chicago",
    entryAudience: ["Support"],
    privateAndPendingHidden: true,
  });

  const expiryScope: Scope = {
    appId: pGrant.appId,
    principalId: randomUUID(),
    profile: profileId,
    expiresAt: new Date(Date.now() + 2400).toISOString(),
    actions: pGrant.actions,
    readRecordIds: pGrant.readRecordIds,
    citationSourceIds: [],
    releaseOnIssue: pGrant.releaseOnIssue,
    proposalTargets: pGrant.proposalTargets,
  };
  const exp = await grant(a, expiryScope);
  assert.equal((await get(exp.token, "discover")).status, 200);
  await new Promise((r) =>
    setTimeout(
      r,
      Math.max(0, Date.parse(expiryScope.expiresAt) - Date.now() + 120),
    ),
  );
  assert.equal((await get(exp.token, "discover")).status, 401);
  assert.equal((await read(exp.token, rule.id, profileId)).status, 401);
  assert.equal((await a.s.run(order)).eligibility, "ineligible");
  passed("Grant expiry", {
    before: 200,
    after: 401,
    otherGrant: 200,
    clock: "PostgreSQL wall clock",
  });

  const f = await transaction((db) => installEvolutionFixtures(db, brain));
  const finance = "fixture.finance@1.0.0",
    oldPin = "fixture.audience-size@1.0.0",
    newPin = "fixture.audience-size@2.0.0";
  const current = await grant(
    a,
    fixtureScope(finance, [f.metric], f.sourceIds),
  );
  const fs = fixtureScope(finance, [f.metric], f.sourceIds, true);
  fs.releaseOnIssue = [
    { recordId: f.metric, revision: 1 },
    { recordId: f.metric, revision: 2 },
  ];
  const reviewer = await grant(a, fs);
  const at = "2026-11-05T23:59:59Z";
  const financial = (token: string, date?: string) =>
    read(token, f.metric, finance, date);
  assert.equal(
    (await json(await financial(current.token))).value.data.amount,
    "18140.00",
  );
  const earlier = await json(await financial(reviewer.token, at));
  assert.equal(earlier.value.data.amount, "18400.00");
  assert.deepEqual(earlier.sourceIds, [f.sourceIds[0]]);
  assert.equal(
    (await json(await financial(reviewer.token, "2026-11-09T16:00:00Z")))
      .revision,
    2,
  );
  assert.equal(
    (await financial(reviewer.token, "2026-11-02T15:59:59Z")).status,
    404,
  );
  assert.equal((await financial(current.token, at)).status, 403);
  for (const token of [a.cookies.upbi_promotions, a.cookies.upbi_support])
    assert.equal((await financial(token)).status, 406);
  async function scopeList(
    gid: string,
    key: "citationSourceIds" | "readRecordIds",
    ids: string[],
  ) {
    await pool().query(
      "UPDATE grants SET scope=jsonb_set(scope,ARRAY[$3::text],$4::jsonb) WHERE brain=$1 AND id=$2",
      [brain, gid, key, JSON.stringify(ids)],
    );
  }
  await scopeList(reviewer.id, "citationSourceIds", []);
  assert.deepEqual(
    (await json(await financial(reviewer.token, at))).sourceIds,
    [],
  );
  await pool().query(
    "UPDATE sources SET active=false WHERE brain=$1 AND id=$2",
    [brain, f.sourceIds[1]],
  );
  assert.equal((await financial(reviewer.token)).status, 404);
  assert.equal((await json(await financial(reviewer.token, at))).revision, 1);
  await scopeList(reviewer.id, "readRecordIds", []);
  assert.equal((await financial(reviewer.token, at)).status, 404);
  assert.equal(
    (await a.owner("/api/v1/owner/grants/" + reviewer.id + "/revoke", {}))
      .status,
    204,
  );
  assert.equal((await financial(reviewer.token, at)).status, 401);
  passed("Knowledge-time financial read", {
    period: "October 2026",
    knownNov5: "USD 18400.00",
    current: "USD 18140.00",
    atRevisionBoundary: 2,
    beforeFirst: 404,
    noHistoryPermission: 403,
    lostRecord: 404,
    lostCitation: [],
    sourceWithdrawn: 404,
    revoked: 401,
  });

  const legacyScope = fixtureScope(
    oldPin,
    f.old.map((r) => r.id),
    f.old.map((r) => r.source),
  );
  legacyScope.releaseOnIssue = f.old.map((r) => ({
    recordId: r.id,
    revision: 1,
  }));
  const legacy = await grant(a, legacyScope);
  const older = () =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ["--import", "tsx", "clients/legacy-size/cli.ts"],
        {
          encoding: "utf8",
          windowsHide: true,
          env: { ...process.env, UPBI_URL: base, UPBI_TOKEN: legacy.token },
        },
      ),
    );
  const originals = older();
  assert.deepEqual(
    originals.map((r: any) => r.value),
    f.old.map((r) => r.value),
  );
  // Replays after the historical example window get a fresh isolated window; no client clock override.
  const end = new Date(
    Math.max(Date.parse("2027-01-01T00:00:00Z"), Date.now() + 86400_000),
  ).toISOString();
  const runSplit = () =>
    transaction((db) =>
      splitCompanySize(db, brain, { start: "2026-12-01T15:00:00Z", end }),
    );
  const mapping = await runSplit();
  assert.deepEqual(await runSplit(), mapping);
  assert.deepEqual(older(), originals);
  const ids = mapping
    .filter((r) => r.successor)
    .map((r) => r.successor as string);
  assert.equal(ids.length, 2);
  const ambiguous = (await work()).migrationReview;
  assert.equal(ambiguous.length, 1);
  assert.equal(ambiguous[0].value, "10–50");
  assert.equal(ambiguous[0].reason, "Unit missing");
  const newScope = fixtureScope(
    newPin,
    ids,
    f.old.map((r) => r.source),
  );
  const next = await grant(a, newScope);
  const items = (await json(await get(next.token, "context?profile=" + newPin)))
    .items;
  assert.deepEqual(
    items.find((i: any) => i.fieldId === "fixture:targetLocationCount").value,
    { min: 1, max: 5 },
  );
  assert.deepEqual(
    items.find((i: any) => i.fieldId === "fixture:targetEmployeeCount").value,
    { min: 1, max: 50 },
  );
  assert.ok(
    items.every((i: any) => i.sourceIds.length === 1 && !i.predecessorId),
  );
  const lineage = await grant(a, {
    ...newScope,
    readRecordIds: [...ids, ...legacyScope.readRecordIds],
  });
  const line = (
    await json(await get(lineage.token, "context?profile=" + newPin))
  ).items;
  assert.ok(
    line.every((i: any) =>
      mapping.some(
        (r) => r.predecessor === i.predecessorId && r.successor === i.id,
      ),
    ),
  );
  const first = f.old[0];
  assert.equal((await read(legacy.token, ids[0], oldPin)).status, 404);
  assert.equal((await read(next.token, first.id, newPin)).status, 404);
  await scopeList(legacy.id, "citationSourceIds", []);
  assert.deepEqual(
    (await json(await read(legacy.token, first.id, oldPin))).sourceIds,
    [],
  );
  await scopeList(legacy.id, "readRecordIds", [first.id]);
  assert.equal((await read(legacy.token, f.old[1].id, oldPin)).status, 404);
  await pool().query(
    "UPDATE size_migrations SET legacy_end=clock_timestamp() WHERE brain=$1",
    [brain],
  );
  assert.equal((await read(legacy.token, first.id, oldPin)).status, 410);
  assert.equal((await read(legacy.token, f.old[1].id, oldPin)).status, 404);
  assert.deepEqual(
    (await json(await get(legacy.token, "discover"))).profiles,
    [],
  );
  assert.ok(
    (await json(await get(next.token, "context?profile=" + newPin))).items
      .length === 2,
  );
  assert.equal(
    (await a.owner("/api/v1/owner/grants/" + legacy.id + "/revoke", {})).status,
    204,
  );
  assert.equal((await read(legacy.token, first.id, oldPin)).status, 401);
  passed("Field split with a pinned older CLI", {
    frozenValues: originals.map((r: any) => r.value),
    resolved: items.map((r: any) => ({ field: r.fieldId, value: r.value })),
    ambiguous: { value: "10–50", reason: "Unit missing", replacements: 0 },
    lineage: "permission-filtered",
    rerun: "same IDs",
    windowEnd: 410,
    hidden: 404,
    revoked: 401,
  });
  await mkdir(".local", { recursive: true });
  await writeFile(
    ".local/milestone-proof.json",
    JSON.stringify(
      {
        runAt: new Date().toISOString(),
        source:
          "Local production Next.js and PostgreSQL, fixture businesses and dated inputs",
        checks,
      },
      null,
      2,
    ) + "\n",
  );
}
exercise()
  .catch((e) => {
    console.error(e.stack ?? e.message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
