import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { promotions, PromotionsError } from "../clients/promotions";
import { support } from "../clients/support";
import { pool, transaction } from "../server/db";
import { createDemo } from "../server/demo";
import { profileId } from "../server/common";
const base = process.env.UPBI_BASE_URL!;
const evidenceLog: { check: string; observation: string }[] = [];
function passed(check: string, observation: string) {
  evidenceLog.push({ check, observation });
  console.log("PASS " + check + " — " + observation);
}
async function start() {
  const response = await fetch(base + "/demo/start", {
    method: "POST",
    redirect: "manual",
    headers: { Origin: base },
  });
  assert.equal(response.status, 303, await response.text());
  const values = Object.fromEntries(
    response.headers.getSetCookie().map((s) => s.split(";")[0].split("=")),
  );
  assert.ok(values.upbi_promotions && values.upbi_support && values.upbi_owner);
  const ownerHeaders = {
    Cookie: "upbi_owner=" + values.upbi_owner,
    Origin: base,
    "Content-Type": "application/json",
  };
  async function ownerCall(path: string, body?: unknown, method?: string) {
    return fetch(base + path, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { ...ownerHeaders, "Idempotency-Key": randomUUID() },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }
  return {
    tokens: values,
    ownerCall,
    p: promotions(base, values.upbi_promotions),
    s: support(base, values.upbi_support),
  };
}
const appGet = (path: string, token: string) =>
  fetch(base + "/api/v1/" + path, {
    headers: { Authorization: "Bearer " + token },
  });
const profileQuery = "?profile=" + profileId;
function cli(
  role: string,
  token: string,
  order: {
    offeringId: string;
    locationId: string;
    guestCount: number;
    pickupAt: string;
  },
  showMinimums = false,
) {
  const output = execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "clients/" + role + "/cli.ts",
      "--offering",
      order.offeringId,
      "--location",
      order.locationId,
      "--guests",
      String(order.guestCount),
      "--pickup-at",
      order.pickupAt,
      ...(showMinimums ? ["--show-minimums"] : []),
    ],
    {
      env: { ...process.env, UPBI_URL: base, UPBI_TOKEN: token },
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return JSON.parse(output);
}
async function walk() {
  const a = await start(),
    snapshot = await a.p.read(),
    offering = snapshot.offerings[0],
    market = snapshot.locations.find((l) => l.name === "Market Kitchen")!,
    kiosk = snapshot.locations.find((l) => l.name === "Station Kiosk")!;
  const order = {
    offeringId: offering.id,
    locationId: market.id,
    guestCount: 10,
    pickupAt: "2026-12-02T13:45:00Z",
  };
  const marketRule = snapshot.rules.find((r) => r.locationId === market.id)!;
  const related =
    "/related" + profileQuery + "&relation=entry%3Aabout&direction=in";
  const reviewList = await (await a.ownerCall("/api/v1/owner/reviews")).json();
  const review = reviewList.items.find(
    (r: any) => r.fieldId === "order:minimumGuests",
  );
  assert.deepEqual(review.baseValue, [12]);
  assert.deepEqual(review.currentValue, [12]);
  assert.deepEqual(review.proposedValue, [10]);
  assert.equal(review.evidence.label, "Kitchen order sheet");
  assert.equal(review.submittedBy.label, "Promotions");
  assert.equal(review.eligibleGrantIds.length, 2);
  const workspace = await (await a.ownerCall("/demo/workspace")).json(),
    promoGrant = workspace.grants.find((g: any) => g.appName === "Promotions");
  const first = cli("promotions", a.tokens.upbi_promotions, order),
    second = cli("support", a.tokens.upbi_support, order);
  assert.equal(first.eligibility, "ineligible");
  assert.equal(second.eligibility, "ineligible");
  assert.equal(first.minimum, 12);
  assert.equal(second.revision, 1);
  assert.equal(first.pickupEntries, 0);
  assert.equal(second.pickupEntries, 1);
  assert.equal(second.pickup.text, null);
  passed(
    "Same order before approval",
    "Both independently launched CLIs returned ineligible at revision 1 and minimum 12.",
  );
  const supportEntry = (
    await (
      await appGet("records/" + offering.id + related, a.tokens.upbi_support)
    ).json()
  ).items[0];
  assert.deepEqual(
    (
      await (
        await appGet(
          "records/" + offering.id + related,
          a.tokens.upbi_promotions,
        )
      ).json()
    ).items,
    [],
  );
  assert.equal(
    (
      await appGet(
        "records/" + supportEntry.id + profileQuery,
        a.tokens.upbi_promotions,
      )
    ).status,
    404,
  );
  const note = (
    await pool().query(
      "SELECT source_id FROM record_notes WHERE brain=$1 AND record_id=$2",
      [snapshot.business.id, marketRule.id],
    )
  ).rows[0].source_id;
  for (const token of [a.tokens.upbi_promotions, a.tokens.upbi_support]) {
    for (const target of [note, review.id, review.evidence.id])
      assert.equal(
        (await appGet("records/" + target + profileQuery, token)).status,
        404,
      );
    for (const q of [
      "Owner margin adjustment",
      "Office managers organizing team breakfasts",
    ])
      assert.deepEqual(
        (
          await (
            await appGet(
              "search" + profileQuery + "&q=" + encodeURIComponent(q),
              token,
            )
          ).json()
        ).items,
        [],
      );
    assert.deepEqual(
      (
        await (
          await appGet(
            "records/" +
              marketRule.id +
              "/related" +
              profileQuery +
              "&relation=evidence%3AsupportedBy&direction=out",
            token,
          )
        ).json()
      ).items,
      [],
    );
  }
  const forbidden = await fetch(base + "/api/v1/proposals", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + a.tokens.upbi_support,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify({
      recordId: marketRule.id,
      fieldId: "order:minimumGuests",
      baseRevision: 1,
      proposedValue: [10],
      evidence: { label: "Fixture", excerpt: "Fixture" },
    }),
  });
  assert.equal(forbidden.status, 403);
  passed(
    "Grant and evidence isolation",
    "Same linked-entry request returned zero entries for Promotions and one for Support. Private and pending records stayed hidden through record, search and evidence reads.",
  );
  const decision = {
    decision: "approve",
    baseRevision: 1,
    releaseToGrantIds: review.eligibleGrantIds,
  };
  const approved = await a.ownerCall(
    "/api/v1/owner/reviews/" + review.id + "/decision",
    decision,
  );
  assert.equal(approved.status, 200, await approved.clone().text());
  const newP = cli("promotions", a.tokens.upbi_promotions, order),
    newS = cli("support", a.tokens.upbi_support, order);
  assert.equal(newP.eligibility, "eligible");
  assert.equal(newS.eligibility, "eligible");
  assert.equal(newP.minimum, 10);
  assert.equal(newS.revision, 2);
  assert.deepEqual(newP.approvedCopy, [
    "Bring the coffee bar to your team breakfast.",
  ]);
  assert.equal(newP.pickupEntries, 0);
  assert.equal(newS.pickup.mode, "apply");
  assert.equal(newS.pickup.text, supportEntry.body);
  for (const c of [a.p, a.s]) {
    assert.equal(
      (await c.run({ ...order, guestCount: 9 })).eligibility,
      "ineligible",
    );
    assert.equal(
      (await c.run({ ...order, locationId: kiosk.id })).eligibility,
      "ineligible",
    );
  }
  const hist = (
    await (
      await a.ownerCall("/api/v1/owner/records/" + marketRule.id + "/history")
    ).json()
  ).items;
  assert.deepEqual(
    hist.map((x: any) => x.value),
    [[12], [10]],
  );
  assert.deepEqual(
    hist.map((x: any) => x.sourceLabel),
    ["Original catering sheet", "Kitchen order sheet"],
  );
  passed(
    "Same order after approval",
    "Both CLIs returned eligible at revision 2 and minimum 10. Only Support applied the Oak Street entrance instruction at 07:45 Chicago.",
  );
  const rev = await a.ownerCall(
    "/api/v1/owner/grants/" + promoGrant.id + "/revoke",
    undefined,
    "POST",
  );
  assert.equal(rev.status, 204);
  await assert.rejects(
    a.p.run(order),
    (e: any) => e instanceof PromotionsError && e.status === 401,
  );
  assert.equal((await a.s.run(order)).eligibility, "eligible");
  const cliFail = (() => {
    try {
      cli("promotions", a.tokens.upbi_promotions, order);
      return false;
    } catch (e: any) {
      return e.status !== 0 && e.stderr.includes("401");
    }
  })();
  assert.ok(cliFail);
  assert.equal(
    cli("support", a.tokens.upbi_support, order).pickup.mode,
    "apply",
  );
  passed(
    "Revoke and refresh both",
    "Promotions returned HTTP 401; a fresh Support request still returned eligible and retrieved its pickup instruction.",
  );
  await partial(a, snapshot, marketRule, order, kiosk.id);
  const b = await start(),
    bs = await b.p.read(),
    bo = {
      ...order,
      offeringId: bs.offerings[0].id,
      locationId: bs.locations.find((l) => l.name === "Market Kitchen")!.id,
    };
  const old = (
    await (await b.ownerCall("/api/v1/owner/reviews")).json()
  ).items.find((r: any) => r.fieldId === "order:minimumGuests");
  const other = await b.p.propose(
    bo,
    11,
    { label: "Revised kitchen sheet", excerpt: "New minimum is eleven." },
    randomUUID(),
  );
  const update = await b.ownerCall(
    "/api/v1/owner/reviews/" + other.id + "/decision",
    { ...decision, releaseToGrantIds: old.eligibleGrantIds },
  );
  assert.equal(update.status, 200);
  const stale = await b.ownerCall(
    "/api/v1/owner/reviews/" + old.id + "/decision",
    { ...decision, releaseToGrantIds: old.eligibleGrantIds },
  );
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, "stale_revision");
  const still = (
    await (await b.ownerCall("/api/v1/owner/reviews")).json()
  ).items.find((r: any) => r.id === old.id);
  assert.deepEqual(
    [still.baseValue, still.currentValue, still.proposedValue],
    [[12], [11], [10]],
  );
  passed(
    "Stale proposal",
    "Approval rejected the stale revision; the owner sees base 12, current 11, proposed 10.",
  );
  const j = await transaction((db) => createDemo(db, base, "juniper"));
  const jj = support(base, j.connected.support.token),
    jp = promotions(base, j.connected.promotions.token);
  assert.equal((await jp.run(j.order)).eligibility, "eligible");
  assert.equal(
    (await jj.run({ ...j.order, pickupAt: "2026-12-02T12:59:59Z" })).pickup
      .text,
    "For pickup before 7 a.m. local time, ring the side-door bell.",
  );
  assert.equal(
    (await jj.run({ ...j.order, pickupAt: "2026-12-02T13:00:00Z" })).pickup
      .mode,
    "omit",
  );
  passed(
    "Juniper fixed local cutoff",
    "Support applied the literal 07:00 instruction at 06:59:59 and omitted it at 07:00 in America/Chicago.",
  );
  await mkdir(".local", { recursive: true });
  await writeFile(
    ".local/walkthrough-proof.json",
    JSON.stringify(
      {
        order: {
          business: "Daybreak Coffee",
          offering: offering.name,
          location: market.name,
          guests: 10,
          pickupAt: order.pickupAt,
        },
        before: { promotions: first, support: second },
        after: { promotions: newP, support: newS },
        afterRevoke: {
          promotions: { status: 401 },
          support: { status: 200, eligibility: "eligible" },
        },
        checks: evidenceLog,
      },
      null,
      2,
    ),
  );
}
async function partial(
  a: Awaited<ReturnType<typeof start>>,
  snap: any,
  market: any,
  order: any,
  kiosk: string,
) {
  const facts = (
    await pool().query(
      "SELECT * FROM policy_facts WHERE brain=$1 AND rule_id=$2",
      [snap.business.id, market.id],
    )
  ).rows;
  const minimum = facts.find((f) => f.field === "minimum"),
    participant = facts.find((f) => f.field === "participation");
  const rawTokens: string[] = [];
  for (const app of ["Promotions", "Support"]) {
    const body = {
      appId: app.toLowerCase() + "-partial",
      principalId: randomUUID(),
      profile: profileId,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      actions: ["context:read"],
      readRecordIds: [
        snap.business.id,
        order.offeringId,
        ...snap.locations.map((l: any) => l.id),
        ...snap.rules.map((r: any) => r.id),
        minimum.id,
      ],
      citationSourceIds: [],
      releaseOnIssue: [
        { recordId: minimum.id, revision: 2 },
        { recordId: market.id, revision: 2 },
      ],
      proposalTargets: [],
    };
    const grant = await a.ownerCall("/api/v1/owner/grants", body);
    assert.equal(grant.status, 201, await grant.clone().text());
    rawTokens.push((await grant.json()).credential);
  }
  const clients = [promotions(base, rawTokens[0]), support(base, rawTokens[1])];
  await pool().query(
    "UPDATE policy_facts SET scoped=true WHERE brain=$1 AND id=$2",
    [snap.business.id, participant.id],
  );
  const external = async () => {
    const rows = [];
    for (const [i, c] of clients.entries()) {
      const raw = (await c.readMinimums()).items;
      assert.equal(raw.length, 1);
      assert.deepEqual(raw[0].value, [10]);
      assert.equal(raw[0].fieldId, "order:minimumGuests");
      const direct = await appGet(
        "records/" + minimum.id + profileQuery,
        rawTokens[i],
      );
      assert.deepEqual(await direct.json(), raw[0]);
      const hidden = await appGet(
        "records/" + market.id + profileQuery,
        rawTokens[i],
      );
      assert.equal(hidden.status, 404);
      const s = await c.read();
      assert.equal(
        s.rules.some((r) => r.id === market.id),
        false,
      );
      const report = await c.run(order);
      assert.equal(report.eligibility, "unknown");
      assert.equal(
        (await c.run({ ...order, locationId: kiosk })).eligibility,
        "ineligible",
      );
      const cliReport = cli(
        i ? "support" : "promotions",
        rawTokens[i],
        order,
        true,
      );
      assert.equal(cliReport.eligibility, "unknown");
      assert.deepEqual(cliReport.authorizedMinimums, raw);
      const links = await appGet(
        "records/" +
          order.offeringId +
          "/related" +
          profileQuery +
          "&relation=entry%3Aabout&direction=in",
        rawTokens[i],
      );
      rows.push({
        raw,
        context: s,
        error: await hidden.json(),
        linked: await links.json(),
        report,
      });
    }
    return rows;
  };
  const privateState = await external();
  await pool().query("DELETE FROM policy_facts WHERE brain=$1 AND id=$2", [
    snap.business.id,
    participant.id,
  ]);
  assert.deepEqual(await external(), privateState);
  passed(
    "Minimum readable, participation private or absent",
    "Both actual CLIs read the typed minimum of 10 and answered unknown in both states. Direct reads, searches, linked records and snapshots were identical. Both clients still declined the explicitly excluded kiosk.",
  );
}
walk()
  .catch((e) => {
    console.error(e.stack ?? e.message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
