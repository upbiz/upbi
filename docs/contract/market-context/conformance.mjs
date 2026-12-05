import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { MarketView } from "./consumer.mjs";
import { mapCompany } from "./crm-mapping.mjs";
const json = async (file) =>
  JSON.parse(await readFile(new URL(file, import.meta.url), "utf8"));
const definition = await json("./profile.json"),
  samples = await json("./businesses.json");
const canonical = (o) =>
  Array.isArray(o)
    ? o.map(canonical)
    : o && typeof o === "object"
      ? Object.fromEntries(
          Object.keys(o)
            .sort()
            .map((k) => [k, canonical(o[k])]),
        )
      : o;
const digest = (o) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(o)))
    .digest("hex");
export async function run({ origin, brain, owner }, validate) {
  const root = origin + definition.basePath,
    pin = "?profile=" + definition.id;
  async function request(path, auth, body) {
    const res = await fetch(root + path, {
      method: body ? "POST" : "GET",
      headers: body
        ? {
            Origin: origin,
            Cookie: "upbi_owner=" + owner,
            "Content-Type": "application/json",
          }
        : auth
          ? { Authorization: "Bearer " + auth }
          : {},
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      cache: "no-store",
    });
    return {
      status: res.status,
      data: await res.json(),
      cache: res.headers.get("cache-control"),
    };
  }
  async function manage(body, status = 200) {
    const r = await request(
      "/owner?businessId=" + encodeURIComponent(brain),
      null,
      body,
    );
    assert.equal(
      r.status,
      status,
      body.operation + " " + JSON.stringify(r.data.error ?? {}),
    );
    return r.data;
  }
  const grant = (app, records) =>
    manage({
      operation: "grant",
      app,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      records,
    });
  const checked = async (p, token) => {
    const r = await request(p, token);
    assert.equal(r.status, 200);
    assert.match(r.cache, /no-store/);
    assert.ok(validate(r.data), JSON.stringify(validate.errors));
    return r.data;
  };
  const rows = [],
    sources = {};
  for (const business of samples)
    for (const ex of business.descriptions) {
      const s = await manage({
        operation: "interpret",
        scope: "company",
        origin: "owner",
        sourceLabel: "Owner interview",
        wording: ex.text,
      });
      assert.equal(s.wording, ex.text);
      sources[ex.key] = s;
      for (const [term, value] of Object.entries(ex.expect))
        assert.deepEqual(
          s.assertions.find((a) => a.term === term)?.value,
          value,
          ex.key + " " + term,
        );
      rows.push(...s.assertions);
    }
  const record = (a, rights = ["evaluate", "display"]) => ({
    id: a.id,
    revision: a.revision,
    rights,
  });
  const bread = sources.bread.assertions,
    cakes = sources.cakes.assertions;
  const territory = bread.find((a) => a.term === "market.served"),
    breadOffering = bread.find((a) => a.term === "offering.product");
  const cakeOffering = cakes.find((a) => a.term === "offering.product");
  const limited = await grant("second-app", [
    record(cakeOffering),
    record(territory),
  ]);
  const internal = sources.pump.assertions.find(
    (a) => a.term === "referral.trigger",
  );
  const primary = await grant(
    "upbiz-staging",
    rows.map((a) =>
      record(
        a,
        a.id === internal.id
          ? ["evaluate"]
          : a.id === breadOffering.id
            ? ["evaluate", "display", "wording"]
            : ["evaluate", "display"],
      ),
    ),
  );
  const discovery = (await request("/discover", primary.token)).data;
  assert.equal(discovery.profiles[0].sha256, digest(definition));
  assert.equal(
    discovery.profiles[0].catalogSha256,
    (await json("./manifest.json")).definitions["company-catalog.json"],
  );
  assert.equal(
    discovery.profiles[0].schemaSha256,
    digest(await json("./response.schema.json")),
  );
  const ctx = "/context" + pin,
    changes = "/changes" + pin;
  const first = await checked(ctx, primary.token),
    second = await checked(ctx, limited.token);
  assert.deepEqual(
    second.assertions.map((a) => a.id),
    [cakeOffering.id],
  );
  assert.equal(
    first.assertions.find((a) => a.id === breadOffering.id).wording,
    samples.at(-1).descriptions[1].text,
  );
  assert.ok(first.assertions.every((a) => !a.citation));
  assert.equal(
    (await request(ctx + "&audience=counterparty", primary.token)).status,
    403,
  );
  assert.equal(
    (await request("/context?profile=business.market-context@2", primary.token))
      .status,
    406,
  );
  assert.equal(
    (await request(changes + "&cursor=" + first.cursor, limited.token)).status,
    404,
  );
  const view = new MarketView({
    issuer: origin,
    businessId: brain,
    app: "upbiz-staging",
    token: primary.token,
    readUrl: root + ctx,
    profile: definition.id,
    validate,
  });
  assert.ok(
    (await view.evaluate("evaluate", (a) => a)).some(
      (a) => a.id === internal.id,
    ),
  );
  assert.ok(
    !(await view.evaluate("display", (a) => a)).some(
      (a) => a.id === internal.id,
    ),
  );
  const handoff = (facts) =>
    facts.some(
      (a) => a.id === territory.id && a.offeringId === breadOffering.id,
    );
  assert.ok(await view.evaluate("display", handoff));
  const deliver = () => view.deliver(handoff, (result) => result);
  await manage({
    operation: "withdraw",
    assertionId: territory.id,
    expectedRevision: territory.revision,
  });
  assert.equal(await deliver(), false);
  const changed = await checked(
    changes + "&cursor=" + first.cursor,
    primary.token,
  );
  assert.deepEqual(changed.removed, [territory.id]);
  assert.equal(changed.updated.length, 0);
  assert.ok(
    (await checked(ctx, primary.token)).assertions.some(
      (a) => a.id === cakeOffering.id,
    ),
  );
  await manage({
    operation: "review",
    assertionId: cakeOffering.id,
    expectedRevision: cakeOffering.revision,
    outcome: "owner-confirmed",
  });
  assert.equal((await checked(ctx, limited.token)).assertions.length, 0);
  const clarify = await manage({
    operation: "interpret",
    wording: "We prefer small chains.",
    sourceLabel: "Owner wording",
    origin: "community",
    scope: "unknown",
  });
  assert.equal(
    clarify.assertions.some((a) => a.term === "audience.size"),
    false,
  );
  const correction = await manage({
    operation: "interpret",
    statementId: clarify.statementId,
    expectedRevision: 1,
    wording: "We prefer chains with up to five locations.",
    sourceLabel: "Revised wording",
    origin: "community",
    scope: "unknown",
  });
  assert.deepEqual(
    correction.assertions.find((a) => a.term === "audience.size").value,
    { dimension: "locationCount", max: 5 },
  );
  assert.equal(
    correction.assertions.find((a) => a.term === "audience.size").strength,
    "preferred",
  );
  await manage(
    {
      operation: "interpret",
      statementId: clarify.statementId,
      expectedRevision: 1,
      wording: "We require chains.",
      sourceLabel: "Stale",
      origin: "community",
      scope: "unknown",
    },
    409,
  );
  const probed = await grant(
    "probe",
    correction.assertions.map((a) => record(a, ["evaluate", "cite"])),
  );
  const probedView = await checked(ctx, probed.token);
  assert.ok(
    probedView.assertions.every(
      (a) =>
        a.origin === "community" &&
        a.review === "unreviewed" &&
        a.citation === "Revised wording" &&
        !a.wording,
    ),
  );
  await manage({
    operation: "withdraw-source",
    statementId: clarify.statementId,
    expectedRevision: 2,
  });
  assert.equal((await checked(ctx, probed.token)).assertions.length, 0);
  await manage({ operation: "revoke", grantId: primary.grantId });
  assert.equal((await request(ctx, primary.token)).status, 401);
  const revoked = await checked(
    changes + "&cursor=" + first.cursor,
    primary.token,
  );
  assert.equal(revoked.updated.length, 0);
  assert.equal(revoked.removed.length, first.assertions.length);
  assert.equal(
    (await checked(changes + "&cursor=" + revoked.cursor, primary.token))
      .removed.length,
    0,
  );
  await assert.rejects(deliver);
  view.disconnect();
  assert.ok(
    view
      .receipts()
      .every((r) => Object.keys(r).sort().join() === "action,at,outcome,run"),
  );
  const row = {
    id: "external-17",
    properties: {
      name: "Fictional",
      city: "Madison",
      country_code: "us",
      numberofemployees: "05",
      industry: "UNKNOWN",
      desired_buyer: "museums",
      lifecyclestage: "customer",
      conservation_zone: "private",
    },
  };
  const mapped = mapCompany(row, {
    contribute: true,
    read: Object.keys(row.properties).filter((k) => k !== "conservation_zone"),
  });
  assert.deepEqual(
    mapped.map((r) => r.outcome),
    ["exact", "partial", "exact", "exact", "partial", "exact", "unsupported"],
  );
  assert.equal(mapped[2].value, "US");
  assert.equal(mapped[3].value, 5);
  assert.equal(mapped[3].source.raw, "05");
  assert.ok(!JSON.stringify(mapped).includes("private"));
  assert.throws(() => mapCompany(row, { contribute: false, read: [] }));
  return {
    businesses: samples.length,
    assertions: first.assertions.length,
    secondPrincipal: second.assertions.length,
    withdrawn: changed.removed.length,
    revoked: revoked.removed.length,
  };
}
