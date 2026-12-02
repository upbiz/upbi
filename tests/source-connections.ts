import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { HttpError } from "../server/common";
import { pool, transaction } from "../server/db";
import { importSource } from "../server/connections/import";
import {
  beginConnection,
  connectStripe,
  connectionToken,
  disconnectSource,
  finishConnection,
  sourceSettings,
} from "../server/connections/oauth";
import { hubspotSegments } from "../server/connections/providers";
import { reviewFinding } from "../server/website/review";
import { ensureRecord, snapshot, startCompany } from "../server/website/store";
import {
  changeImportSchedule,
  listImportSchedules,
  nextImportRun,
  previousReportMonth,
  runScheduledImports,
  saveImportSchedule,
} from "../server/connections/schedules";

const actor = "owner-test-source",
  viewer = "viewer-test-source";
const scope = "https://www.googleapis.com/auth/drive.file";
const fetchSaved = globalThis.fetch;
const environment = {
  UPBI_BASE_URL: "http://127.0.0.1:4300",
  BETTER_AUTH_SECRET: "fixture-source-connections-secret-0123456789",
  GOOGLE_DRIVE_CLIENT_ID: "mock-drive",
  GOOGLE_DRIVE_CLIENT_SECRET: "mock-drive-secret",
  GOOGLE_DRIVE_PICKER_KEY: "mock-picker",
  GOOGLE_DRIVE_APP_ID: "1234",
  HUBSPOT_CLIENT_ID: "mock-hub",
  HUBSPOT_CLIENT_SECRET: "mock-hub-secret",
  QUICKBOOKS_CLIENT_ID: "quickbooks-fixture",
  QUICKBOOKS_CLIENT_SECRET: "quickbooks-fixture-secret",
  QUICKBOOKS_ENVIRONMENT: "sandbox",
};
Object.assign(process.env, environment);
let documentText = "Original support and escalation policy.",
  challenge = "",
  refreshes = 0,
  portal = 1234;
const chambers = {
  listId: "9",
  name: "UPBI Test - Chambers",
  objectTypeId: "0-2",
};
const another = {
  listId: "10",
  name: "UPBI Test - Vendors",
  objectTypeId: "0-2",
};
const contacts = { listId: "11", name: "People", objectTypeId: "0-1" };
let segmentAllowed = true,
  chamberMembership = "31";
const stripeKey = "rk_test_fixturekey123456";
let stripePaged = false;
let emptyQuickBooksReport = false;
let expectedReportMonth = "2020-02",
  reportReads = 0;
let deniedPolicy = false;
let waitForPolicyExport: (() => Promise<void>) | undefined;
globalThis.fetch = async (input, init) => {
  const url = new URL(input.toString());
  if (url.hostname === "api.stripe.com") {
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(url.pathname, "/v1/subscriptions");
    assert.equal(url.searchParams.get("status"), "all");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      `Bearer ${stripeKey}`,
    );
    const price = {
      id: "price_123",
      nickname: "Team",
      recurring: { interval: "month", interval_count: 1 },
    };
    const first = {
      id: "sub_123",
      status: "active",
      livemode: false,
      cancel_at_period_end: true,
      items: { has_more: stripePaged, data: [{ price }, { price }] },
      customer: "cus_NEVER_STORE",
    };
    return Response.json({
      has_more: !url.searchParams.has("starting_after"),
      data: url.searchParams.has("starting_after")
        ? [
            {
              ...first,
              id: "sub_456",
              status: "canceled",
              cancel_at_period_end: false,
            },
          ]
        : [first],
    });
  }
  if (url.hostname === "oauth.platform.intuit.com") {
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Basic " +
        Buffer.from("quickbooks-fixture:quickbooks-fixture-secret").toString(
          "base64",
        ),
    );
    assert.equal(
      new URLSearchParams(String(init?.body)).has("client_secret"),
      false,
    );
    return Response.json({
      access_token: "qb-token",
      refresh_token: "qb-refresh",
      expires_in: 3600,
    });
  }
  if (url.hostname === "sandbox-quickbooks.api.intuit.com") {
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer qb-token",
    );
    if (url.pathname.endsWith("/companyinfo/123"))
      return Response.json({ CompanyInfo: { Id: "1" } });
    assert.equal(url.pathname, "/v3/company/123/reports/ProfitAndLoss");
    reportReads++;
    const [year, month] = expectedReportMonth.split("-").map(Number);
    const start = `${expectedReportMonth}-01`,
      end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    assert.equal(url.searchParams.get("start_date"), start);
    assert.equal(url.searchParams.get("end_date"), end);
    assert.equal(url.searchParams.get("accounting_method"), "Accrual");
    assert.equal(url.searchParams.get("summarize_column_by"), "Total");
    if (emptyQuickBooksReport)
      return Response.json({
        Header: {
          ReportName: "ProfitAndLoss",
          StartPeriod: start,
          EndPeriod: end,
          Currency: "USD",
          ReportBasis: "Accrual",
          Option: [{ Name: "NoReportData", Value: "true" }],
        },
        Columns: { Column: [{ ColType: "Account" }] },
      });
    return Response.json({
      Header: {
        ReportName: "ProfitAndLoss",
        StartPeriod: start,
        EndPeriod: end,
        Currency: "USD",
        ReportBasis: "Accrual",
      },
      Columns: { Column: [{ ColType: "Account" }, { ColType: "Money" }] },
      Rows: {
        Row: [
          {
            group: "Income",
            Rows: {
              Row: [
                {
                  ColData: [
                    { value: "Personal customer data" },
                    { value: "125.00" },
                  ],
                },
              ],
            },
            Summary: {
              ColData: [{ value: "Total Income" }, { value: "125.00" }],
            },
          },
          {
            group: "NetIncome",
            Summary: {
              ColData: [{ value: "Net Income" }, { value: "-42.75" }],
            },
          },
        ],
      },
    });
  }
  if (
    url.host === "oauth2.googleapis.com" ||
    url.pathname === "/oauth/2026-03/token"
  ) {
    assert.equal(init?.method, "POST");
    const form = new URLSearchParams(String(init.body));
    const drive = url.host === "oauth2.googleapis.com";
    const refresh = form.get("grant_type") === "refresh_token";
    if (refresh) refreshes++;
    if (drive && !refresh)
      assert.equal(
        createHash("sha256")
          .update(form.get("code_verifier")!)
          .digest("base64url"),
        challenge,
      );
    return Response.json({
      access_token: drive ? "drive-access-test" : "hub-access-test",
      refresh_token: refresh ? undefined : "fixture-refresh",
      expires_in: drive && !refresh ? 1 : 3600,
      ...(drive ? { scope } : { hub_id: portal }),
    });
  }
  if (url.host === "www.googleapis.com") {
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer drive-access-test",
    );
    if (url.pathname.includes("deniedFile"))
      return new Response(null, { status: 403 });
    if (url.pathname.endsWith("/export")) {
      assert.equal(url.searchParams.get("mimeType"), "text/plain");
      if (deniedPolicy) return new Response(null, { status: 503 });
      await waitForPolicyExport?.();
      return new Response(documentText);
    }
    return Response.json({
      id: "fixtureDoc",
      name: "Support handbook",
      mimeType: "application/vnd.google-apps.document",
    });
  }
  assert.equal(url.host, "api.hubapi.com");
  assert.equal(
    new Headers(init?.headers).get("Authorization"),
    "Bearer hub-access-test",
  );
  if (url.pathname === "/crm/objects/2026-09/deals/search") {
    assert.equal(init?.method, "POST");
    const { filterGroups } = JSON.parse(String(init.body));
    assert.deepEqual(
      filterGroups.map(
        (group: { filters: { propertyName: string }[] }) =>
          group.filters[0].propertyName,
      ),
      ["hs_is_closed_won", "hs_is_closed_lost"],
    );
    return Response.json({
      results: [{ id: "21", properties: { dealname: "Spring deal" } }],
    });
  }
  if (url.pathname === "/crm/objects/2026-09/deals/21") {
    assert.equal(url.searchParams.get("associations"), "companies");
    return Response.json({
      id: "21",
      properties: {
        dealname: "Spring deal",
        hs_is_closed_won: "true",
        hs_is_closed_lost: "false",
        closed_won_reason: "Partner referral",
      },
      associations: { companies: { results: [{ id: "14" }] } },
    });
  }
  if (url.pathname.startsWith("/crm/lists/2026-09/")) {
    if (!segmentAllowed) return new Response(null, { status: 403 });
    const suffix = url.pathname.slice("/crm/lists/2026-09/".length);
    if (suffix === "search") {
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(String(init.body)), {
        objectTypeId: "0-2",
        count: 50,
        query: "UPBI Test",
      });
      return Response.json({
        lists: [chambers, another, contacts],
        hasMore: false,
      });
    }
    assert.equal(init?.method ?? "GET", "GET");
    if (suffix === "9/memberships")
      return Response.json(
        url.searchParams.has("after")
          ? { results: [{ recordId: chamberMembership }] }
          : {
              results: [{ recordId: "14" }],
              paging: { next: { after: "page-2" } },
            },
      );
    if (suffix === "10/memberships")
      return Response.json({ results: [{ recordId: "32" }] });
    const segment = [chambers, another, contacts].find(
      (row) => row.listId === suffix,
    );
    return segment
      ? Response.json({ list: segment })
      : new Response(null, { status: 404 });
  }
  if (url.pathname === "/crm/objects/2026-03/companies/batch/read") {
    assert.equal(init?.method, "POST");
    const { inputs } = JSON.parse(String(init.body));
    assert.ok(
      inputs.every(({ id }: { id: string }) =>
        ["14", chamberMembership, "32"].includes(id),
      ),
    );
    return Response.json({
      status: "COMPLETE",
      results: [
        ...inputs.map(({ id }: { id: string }) => ({
          id,
          properties: {
            name: id === "14" ? "Fixture partner" : "Member " + id,
          },
        })),
        { id: "98", properties: { name: "Unrelated company" } },
      ],
    });
  }
  assert.equal(init?.method ?? "GET", "GET");
  assert.equal(url.searchParams.get("limit"), "50");
  if (url.pathname.endsWith("/companies"))
    return Response.json({
      results: [{ id: "14", properties: { name: "Fixture partner" } }],
    });
  assert.equal(url.searchParams.get("associations"), "companies");
  return Response.json({
    results: [
      {
        id: "21",
        properties: { dealname: "Spring deal" },
        associations: { companies: { results: [{ id: "14" }, { id: "99" }] } },
      },
    ],
  });
};
const hasStatus = (n: number) => (error: unknown) =>
  error instanceof HttpError && error.status === n;

async function run() {
  const brain = await transaction(async (db) => {
    const key = await startCompany(db, environment.UPBI_BASE_URL, actor, {
      name: "Source connection fixture",
    });
    const user = randomUUID();
    await db.query(
      'INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,$2,$3,true)',
      [user, "Fixture viewer", user + "@example.test"],
    );
    await db.query(
      "INSERT INTO website_members(brain,actor,role,member_user_id) VALUES($1,$2,'viewer',$3)",
      [key, viewer, user],
    );
    return key;
  });
  const begin = async (provider: "drive" | "hubspot" | "quickbooks") =>
    new URL(
      await transaction((db) => beginConnection(db, brain, actor, provider)),
    );
  const see = (principal = actor) =>
    transaction((db) => snapshot(db, brain, principal), true);
  const drive = await begin("drive");
  challenge = drive.searchParams.get("code_challenge")!;
  const state = drive.searchParams.get("state")!;
  assert.equal(drive.searchParams.get("scope"), scope);
  await assert.rejects(
    finishConnection("drive", viewer, state, "mock-code"),
    hasStatus(404),
  );
  await assert.rejects(
    finishConnection("hubspot", actor, state, "mock-code"),
    hasStatus(404),
  );
  assert.equal(
    (await finishConnection("drive", actor, state, "mock-code")).connected,
    true,
  );
  assert.deepEqual((await see()).connectedSources, ["drive"]);
  assert.equal((await see(viewer)).connectedSources, undefined);
  await assert.rejects(
    finishConnection("drive", actor, state, "mock-code"),
    hasStatus(404),
  );
  await assert.rejects(
    transaction((db) => sourceSettings(db, brain, viewer)),
    hasStatus(404),
  );
  const encrypted = await pool().query(
    "SELECT credential FROM source_connections WHERE brain=$1",
    [brain],
  );
  assert.doesNotMatch(
    encrypted.rows[0].credential,
    /fixture-refresh|drive-access-test/,
  );
  await assert.rejects(
    importSource(brain, viewer, "drive", ["fixtureDoc"]),
    hasStatus(404),
  );
  await assert.rejects(
    importSource(brain, actor, "drive", ["deniedFile"]),
    hasStatus(409),
  );
  assert.deepEqual(
    await importSource(brain, actor, "drive", ["fixtureDoc", "fixtureDoc"]),
    { pending: 1, checked: 1 },
  );
  assert.equal(refreshes, 1);
  assert.deepEqual(await importSource(brain, actor, "drive", ["fixtureDoc"]), {
    pending: 0,
    checked: 1,
  });
  const imported = (await see()).records.find(
    (record) => record.label === "Support handbook",
  )!;
  assert.equal(
    imported.findings[0].url,
    "https://drive.google.com/open?id=fixtureDoc",
  );
  assert.deepEqual(imported.navigationPath?.slice(0, 2), [
    "Business improvement and knowledge",
    "Imported documents",
  ]);
  assert.equal(imported.approved, false);
  assert.equal(imported.findings[0].connector, true);
  assert.ok(
    !(await see(viewer)).records.some((record) => record.id === imported.id),
  );
  documentText = "Later revision of the escalation policy.";
  assert.equal(
    (await importSource(brain, actor, "drive", ["fixtureDoc"])).pending,
    1,
  );
  const changed = (await see()).records.find(({ id }) => id === imported.id)!;
  const pending = changed.findings.find((f) => f.status === "pending")!;
  const approve = (change: Record<string, unknown>) =>
    transaction((db) =>
      reviewFinding(db, brain, actor, {
        recordId: imported.id,
        action: "approve",
        grantIds: [],
        ...change,
      }),
    );
  await approve({
    revision: changed.revision,
    value: "Owner verified policy",
    source: "Owner",
    excerpt: "Signed policy",
  });
  await assert.rejects(
    approve({ revision: changed.revision + 1, findingId: pending.id }),
    hasStatus(409),
  );
  assert.equal(
    (await see()).records.find(({ id }) => id === imported.id)?.value,
    "Owner verified policy",
  );

  const connectHubSpot = async () => {
    const url = await begin("hubspot");
    assert.deepEqual(url.searchParams.get("scope")?.split(" ").sort(), [
      "crm.objects.companies.read",
      "crm.objects.deals.read",
      "oauth",
    ]);
    await finishConnection(
      "hubspot",
      actor,
      url.searchParams.get("state")!,
      "hub-code",
    );
  };
  await connectHubSpot();
  assert.deepEqual(await importSource(brain, actor, "hubspot", []), {
    pending: 2,
    checked: 2,
  });
  assert.deepEqual(await importSource(brain, actor, "hubspot", []), {
    pending: 0,
    checked: 2,
  });
  const owner = await see(),
    deals = owner.records.find((r) => r.label === "Spring deal"),
    company = owner.records.find((r) => r.label === "Fixture partner");
  assert.deepEqual(owner.sourceRelationships, [
    { from: deals?.id, to: company?.id, label: "Associated in HubSpot" },
  ]);
  assert.equal((await see(viewer)).sourceRelationships?.length, 0);
  assert.match(deals?.findings[0].url ?? "", /1234\/record\/0-3\/21$/);
  const browse = async () => {
    const { tokens } = await transaction((db) =>
      connectionToken(db, brain, actor, "hubspot"),
    );
    return hubspotSegments(tokens.access, "UPBI Test");
  };
  assert.deepEqual(await browse(), {
    segments: [
      { id: "9", name: chambers.name },
      { id: "10", name: another.name },
    ],
    more: false,
  });
  const segmentImport = (segment: string) =>
    importSource(brain, actor, "hubspot", [], segment);
  segmentAllowed = false;
  await assert.rejects(
    browse(),
    (error) =>
      error instanceof HttpError && error.code === "hubspot_segment_scope",
  );
  await assert.rejects(segmentImport("9"), hasStatus(409));
  segmentAllowed = true;
  await assert.rejects(segmentImport("11"), hasStatus(422));
  await assert.rejects(segmentImport("99"), hasStatus(404));
  const upgrade = new URL(
    await transaction((db) =>
      beginConnection(db, brain, actor, "hubspot", true),
    ),
  );
  assert.equal(upgrade.searchParams.get("optional_scope"), "crm.lists.read");
  await finishConnection(
    "hubspot",
    actor,
    upgrade.searchParams.get("state")!,
    "hub-code",
  );
  assert.deepEqual(await segmentImport("9"), {
    pending: 2,
    checked: 2,
    segment: chambers.name,
  });
  assert.deepEqual(await segmentImport("9"), {
    pending: 0,
    checked: 2,
    segment: chambers.name,
  });
  assert.deepEqual(await segmentImport("10"), {
    pending: 2,
    checked: 1,
    segment: another.name,
  });
  const importedProfiles = await see();
  const icps = importedProfiles.records.filter((row) => row.kind === "ICP");
  assert.equal(icps.length, 2);
  const chamber = icps.find((row) => row.label.includes("Chambers"))!;
  assert.equal(chamber.approved, false);
  assert.match(chamber.findings[0].url ?? "", /1234\/objectLists\/9\/$/);
  assert.ok(
    !importedProfiles.records.some((row) => row.label === "Unrelated company"),
  );
  assert.ok(!(await see(viewer)).records.some((row) => row.kind === "ICP"));
  assert.equal(
    importedProfiles.sourceRelationships?.filter((e) => e.from === chamber.id)
      .length,
    2,
  );
  await approve({
    recordId: chamber.id,
    revision: chamber.revision,
    findingId: chamber.findings[0].id,
  });
  chamberMembership = "33";
  assert.deepEqual(await segmentImport("9"), {
    pending: 2,
    checked: 2,
    segment: chambers.name,
  });
  const changedSegment = await see();
  const same = changedSegment.records.find((row) => row.id === chamber.id)!;
  assert.ok(same.approved);
  assert.equal(same.value, chamber.value);
  assert.equal(
    same.findings
      .find((f) => f.status === "pending")
      ?.excerpt.includes("Member 33"),
    true,
  );
  assert.equal(
    changedSegment.sourceRelationships?.some(
      (e) =>
        e.from === chamber.id &&
        e.to ===
          changedSegment.records.find((r) => r.label === "Member 31")?.id,
    ),
    false,
  );
  assert.equal(
    changedSegment.sourceRelationships?.some(
      (e) => e.from === deals?.id && e.to === company?.id,
    ),
    true,
  );
  assert.deepEqual(
    await importSource(brain, actor, "hubspot", [], undefined, {
      kind: "hubspot-outcomes",
    }),
    { checked: 2, pending: 1 },
  );
  const outcomes = await see();
  const dealOutcome = outcomes.records.find(
    (record) => record.label === "Deal outcome · Spring deal",
  )!;
  assert.match(dealOutcome.value, /Closed won.*Partner referral/);
  assert.ok(
    outcomes.sourceRelationships?.some(
      (edge) =>
        edge.from === dealOutcome.id &&
        edge.to === chamber.id &&
        edge.label === "Outcome evidence for ICP",
    ),
  );
  assert.ok(
    !outcomes.sourceRelationships?.some(
      (edge) =>
        edge.from === dealOutcome.id &&
        edge.to === icps.find((row) => row.label.includes("Vendors"))!.id,
    ),
  );

  const location = await transaction(async (db) => {
    const source = (
      await db.query<{ id: string }>(
        "SELECT source_id AS id FROM knowledge WHERE brain=$1 AND id=$1",
        [brain],
      )
    ).rows[0].id;
    return ensureRecord(
      db,
      brain,
      "test-location",
      "Location",
      "Market Kitchen",
      "Market Kitchen",
      source,
      true,
    );
  });
  documentText =
    "This pickup policy applies before 7 a.m. local time at Market Kitchen.\nContact the site manager if the service door is closed.";
  const policyImport = (targets: string[]) =>
    importSource(brain, actor, "drive", ["fixtureDoc"], undefined, {
      kind: "drive-policies",
      targets,
    });
  await assert.rejects(policyImport([randomUUID()]), hasStatus(400));
  assert.equal((await policyImport([location])).pending, 1);
  assert.equal((await policyImport([location])).pending, 0);
  const policies = await see();
  const policy = policies.records.find((row) =>
    row.label.startsWith("Policy or SOP"),
  )!;
  assert.match(policy.value, /before 7 a.m. local time at Market Kitchen/);
  assert.ok(
    policies.sourceRelationships?.some(
      (edge) => edge.from === policy.id && edge.to === location,
    ),
  );
  await approve({
    recordId: policy.id,
    revision: policy.revision,
    findingId: policy.findings[0].id,
  });
  assert.ok(!(await see(viewer)).records.some((row) => row.id === policy.id));

  const stripeImport = () =>
    importSource(brain, actor, "stripe", [], undefined, {
      kind: "stripe-outcomes",
    });
  await assert.rejects(
    transaction((db) =>
      connectStripe(db, brain, actor, "sk_test_unrestricted"),
    ),
    hasStatus(400),
  );
  await assert.rejects(
    transaction((db) => connectStripe(db, brain, viewer, stripeKey)),
    hasStatus(404),
  );
  await transaction((db) => connectStripe(db, brain, actor, stripeKey));
  const sealed = (
    await pool().query(
      "SELECT credential FROM source_connections WHERE brain=$1 AND provider='stripe'",
      [brain],
    )
  ).rows[0].credential;
  assert.ok(!sealed.includes(stripeKey));
  stripePaged = true;
  await assert.rejects(
    stripeImport(),
    (error: unknown) =>
      error instanceof HttpError && error.code === "stripe_incomplete",
  );
  stripePaged = false;
  assert.deepEqual(await stripeImport(), { pending: 1, checked: 1 });
  assert.equal((await stripeImport()).pending, 0);
  const stripe = (await see()).records.find((row) =>
    row.label.startsWith("Subscription outcomes"),
  )!;
  assert.match(
    stripe.value,
    /1 active,.*1 canceled,.*1 active or trialing set to cancel/,
  );
  assert.doesNotMatch(JSON.stringify(stripe), /NEVER_STORE/);

  const intuit = await begin("quickbooks");
  assert.equal(
    intuit.searchParams.get("scope"),
    "com.intuit.quickbooks.accounting",
  );
  assert.equal(
    (
      await finishConnection(
        "quickbooks",
        actor,
        intuit.searchParams.get("state")!,
        "qb-code",
        "123",
      )
    ).connected,
    true,
  );
  const report = (month: string) =>
    importSource(brain, actor, "quickbooks", [], undefined, {
      kind: "quickbooks-profit-loss",
      month,
    });
  await assert.rejects(report("2099-12"), hasStatus(422));
  emptyQuickBooksReport = true;
  assert.deepEqual(await report("2020-02"), { pending: 0, checked: 0 });
  emptyQuickBooksReport = false;
  assert.deepEqual(await report("2020-02"), { pending: 1, checked: 1 });
  assert.equal((await report("2020-02")).pending, 0);
  const finance = (await see()).records.find((row) =>
    row.label.startsWith("Profit and loss"),
  )!;
  assert.match(
    finance.value,
    /sandbox · Accrual · USD\nIncome: 125.00\nNet income: -42.75/,
  );
  assert.doesNotMatch(JSON.stringify(finance), /Personal customer data/);
  assert.deepEqual(finance.navigationPath?.slice(0, 2), [
    "Finance and accounting",
    "Profit and loss",
  ]);
  assert.match(finance.findings[0].excerpt, /QuickBooks Profit and Loss/);
  await approve({
    recordId: finance.id,
    revision: finance.revision,
    findingId: finance.findings[0].id,
  });
  assert.ok(!(await see(viewer)).records.some((row) => row.id === finance.id));

  assert.equal(
    nextImportRun("daily", new Date("2028-02-28T06:01Z")).toISOString(),
    "2028-02-29T06:00:00.000Z",
  );
  assert.equal(
    nextImportRun("weekly", new Date("2028-01-01T10:00Z")).toISOString(),
    "2028-01-03T06:00:00.000Z",
  );
  assert.equal(
    nextImportRun("monthly", new Date("2027-12-31T12:00Z")).toISOString(),
    "2028-01-01T06:00:00.000Z",
  );
  assert.equal(previousReportMonth(new Date("2028-01-01T06:00Z")), "2027-12");
  const financeSchedule = { kind: "quickbooks-profit-loss" } as const;
  const schedule = (principal = actor) =>
    transaction((db) =>
      saveImportSchedule(
        db,
        brain,
        principal,
        "quickbooks",
        financeSchedule,
        "monthly",
      ),
    );
  const schedules = (principal = actor) =>
    transaction((db) => listImportSchedules(db, brain, principal), true);
  const forceDue = (scheduleId: string) =>
    pool().query(
      "UPDATE source_import_schedules SET next_run_at=now()-interval '1 minute' WHERE brain=$1 AND id=$2",
      [brain, scheduleId],
    );
  await assert.rejects(schedule(viewer), hasStatus(404));
  await assert.rejects(schedules(viewer), hasStatus(404));
  await assert.rejects(
    transaction((db) =>
      saveImportSchedule(
        db,
        brain,
        actor,
        "hubspot",
        financeSchedule,
        "monthly",
      ),
    ),
    hasStatus(400),
  );
  await schedule();
  await schedule();
  assert.equal((await schedules()).length, 1);
  const scheduledFinance = (await schedules())[0];
  assert.equal(scheduledFinance.cadence, "monthly");
  assert.equal(scheduledFinance.lastStatus, null);
  await forceDue(scheduledFinance.id);
  expectedReportMonth = previousReportMonth(new Date());
  const before = reportReads;
  const ticks = await Promise.all([
    runScheduledImports(),
    runScheduledImports(),
  ]);
  assert.equal(ticks[0].completed + ticks[1].completed, 1);
  assert.equal(reportReads - before, 1);
  const scheduledRecord = (await see()).records.find(
    (row) => row.label === `Profit and loss · ${expectedReportMonth} · sandbox`,
  )!;
  assert.equal(scheduledRecord.visibility, "private");
  assert.equal(scheduledRecord.findings[0].status, "pending");
  assert.ok(
    !(await see(viewer)).records.some((row) => row.id === scheduledRecord.id),
  );
  const receipt = (await schedules())[0];
  assert.equal(receipt.lastStatus, "completed");
  assert.equal(receipt.pending, 1);
  assert.equal(receipt.checked, 1);
  assert.ok(receipt.nextRunAt! > receipt.lastRunAt!);
  assert.deepEqual(await runScheduledImports(), { completed: 0, failed: 0 });

  await transaction((db) =>
    saveImportSchedule(
      db,
      brain,
      actor,
      "drive",
      { kind: "drive-policies", files: ["fixtureDoc"], targets: [location] },
      "weekly",
    ),
  );
  const scheduledDrive = (await schedules()).find(
    (row) => row.provider === "drive",
  )!;
  await assert.rejects(
    transaction((db) =>
      saveImportSchedule(
        db,
        brain,
        actor,
        "drive",
        {
          kind: "drive-policies",
          files: ["anotherDoc", "fixtureDoc"],
          targets: [],
        },
        "daily",
      ),
    ),
    hasStatus(409),
  );
  await forceDue(scheduledDrive.id);
  deniedPolicy = true;
  assert.deepEqual(await runScheduledImports(), { completed: 0, failed: 1 });
  const failure = (await schedules()).find(
    (row) => row.id === scheduledDrive.id,
  )!;
  assert.equal(failure.lastStatus, "failed");
  assert.equal(failure.pending, null);
  assert.ok(failure.nextRunAt! > failure.lastRunAt!);
  const change = (action: "pause" | "resume" | "remove") =>
    transaction((db) =>
      changeImportSchedule(
        db,
        brain,
        actor,
        "drive",
        scheduledDrive.id,
        action,
      ),
    );
  await change("pause");
  assert.equal(
    (await schedules()).find((row) => row.id === scheduledDrive.id)!.nextRunAt,
    null,
  );
  assert.deepEqual(await runScheduledImports(), { completed: 0, failed: 0 });
  await change("resume");
  assert.ok(
    (await schedules()).find((row) => row.id === scheduledDrive.id)!.nextRunAt,
  );
  const reconnect = await begin("drive");
  challenge = reconnect.searchParams.get("code_challenge")!;
  assert.equal(
    (
      await finishConnection(
        "drive",
        actor,
        reconnect.searchParams.get("state")!,
        "mock-code",
      )
    ).connected,
    true,
  );
  assert.equal(
    (await schedules()).find((row) => row.id === scheduledDrive.id)?.nextRunAt,
    null,
  );
  await change("resume");
  await forceDue(scheduledDrive.id);
  deniedPolicy = false;
  documentText =
    "The pickup policy should stay out of review after the connection is removed.";
  let startExport!: () => void;
  let releaseExport!: () => void;
  const exportStarted = new Promise<void>((resolve) => {
    startExport = resolve;
  });
  const exportReleased = new Promise<void>((resolve) => {
    releaseExport = resolve;
  });
  waitForPolicyExport = async () => {
    startExport();
    await exportReleased;
  };
  const duringImport = runScheduledImports();
  await Promise.race([
    exportStarted,
    duringImport.then(() => {
      throw new Error("The scheduled Drive export did not start.");
    }),
  ]);
  await transaction((db) => disconnectSource(db, brain, actor, "drive"));
  releaseExport();
  assert.deepEqual(await duringImport, { completed: 0, failed: 0 });
  assert.ok(!(await schedules()).some((row) => row.id === scheduledDrive.id));
  assert.ok(
    !(await see()).records.some((row) =>
      row.findings.some((finding) =>
        finding.value.includes("after the connection is removed"),
      ),
    ),
  );
  console.log(
    "PASS scheduled imports honor UTC cadence, current ownership, exclusive claims, private review, safe failure receipts, pause/resume and disconnect.",
  );
  await transaction((db) => disconnectSource(db, brain, actor, "hubspot"));
  await assert.rejects(
    importSource(brain, actor, "hubspot", []),
    hasStatus(409),
  );
  await connectHubSpot();
  assert.equal((await importSource(brain, actor, "hubspot", [])).pending, 0);
  portal = 3456;
  await connectHubSpot();
  assert.equal((await importSource(brain, actor, "hubspot", [])).pending, 2);
  console.log(
    "PASS provider authorization, scoped segments, linked and reviewable deal outcomes and policies, private Stripe status aggregates and QuickBooks report totals, repeat imports and disconnect.",
  );
}
run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    globalThis.fetch = fetchSaved;
    await pool().end();
  });
