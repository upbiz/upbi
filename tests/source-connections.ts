import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { HttpError } from "../server/common";
import { pool, transaction } from "../server/db";
import { importSource } from "../server/connections/import";
import {
  beginConnection,
  disconnectSource,
  finishConnection,
  sourceSettings,
} from "../server/connections/oauth";
import { reviewFinding } from "../server/website/review";
import { snapshot, startCompany } from "../server/website/store";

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
};
Object.assign(process.env, environment);
let documentText = "Original support and escalation policy.",
  challenge = "",
  refreshes = 0,
  portal = 1234;
globalThis.fetch = async (input, init) => {
  const url = new URL(input.toString());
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
  assert.equal(init?.method ?? "GET", "GET");
  if (url.host === "www.googleapis.com") {
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer drive-access-test",
    );
    if (url.pathname.includes("deniedFile"))
      return new Response(null, { status: 403 });
    if (url.pathname.endsWith("/export")) {
      assert.equal(url.searchParams.get("mimeType"), "text/plain");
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
  const begin = async (provider: "drive" | "hubspot") =>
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
  assert.equal(imported.approved, false);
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
    "PASS provider fixture OAuth, refresh, owner review, deduplication, stale correction, HubSpot links, and disconnect.",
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
