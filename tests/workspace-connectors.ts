import assert from "node:assert/strict";
import { pool, transaction } from "../server/db";
import {
  beginConnection,
  connectionToken,
  finishConnection,
} from "../server/connections/oauth";
import { importSource } from "../server/connections/import";
import { sourceResources } from "../server/connections/workspace-providers";
import {
  gmailScope,
  outlookScope,
  teamsScopes,
} from "../server/connections/providers";
import { snapshot, startCompany } from "../server/website/store";
import {
  listImportSchedules,
  runScheduledImports,
  saveImportSchedule,
} from "../server/connections/schedules";
import type {
  ResourceProvider,
  ResourceImport,
} from "../server/connections/catalog";

const actor = "owner-connector-fixture";
const origin = "http://127.0.0.1:4999";
const pageId = "3f1474d6-6f5e-46e4-add8-2c41920df311";
const notionPage = {
  id: pageId,
  object: "page",
  url: "https://www.notion.so/Policy",
  properties: {
    title: { type: "title", title: [{ plain_text: "Returns policy" }] },
  },
};
const folderId = "AAMkAGV-mailbox1=";
const channel = {
  id: "C100",
  name: "support",
  is_member: true,
  is_private: false,
  is_archived: false,
};
const teamId = "d0924a1b-d904-47a3-aac0-ecd1557f4873";
const teamsChannel = {
  id: "19:connector_test@thread.tacv2",
  displayName: "Support operations",
  membershipType: "standard",
};
const privateTeamsChannel = {
  ...teamsChannel,
  id: "19:private_test@thread.tacv2",
  membershipType: "private",
};
const teamsSelection = (channelId: string) =>
  teamId + "/" + Buffer.from(channelId).toString("base64url");
const tokenFor = (provider: string) => provider + "-access-fixture";
const access = (provider: string) => ({
  access_token: tokenFor(provider),
  refresh_token: "refresh-fixture",
  expires_in: 3600,
});
const json = Response.json;
const savedFetch = globalThis.fetch;
const calls: URL[] = [];
let unsafeSalesforce = false;
let denyTeamsMessageScope = false;

globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  calls.push(url);
  const headers = new Headers(init?.headers);
  const authenticate = (provider: string) =>
    assert.equal(headers.get("Authorization"), "Bearer " + tokenFor(provider));
  const pathname = url.pathname;
  if (url.host === "api.notion.com" && pathname === "/v1/oauth/token") {
    assert.equal(headers.get("Content-Type"), "application/json");
    assert.match(headers.get("Authorization")!, /^Basic /);
    assert.equal(
      JSON.parse(String(init?.body)).grant_type,
      "authorization_code",
    );
    return json({ access_token: tokenFor("notion"), workspace_id: pageId });
  }
  if (url.host === "oauth2.googleapis.com")
    return json({ ...access("gmail"), scope: gmailScope });
  if (
    url.host === "login.microsoftonline.com" &&
    pathname.startsWith("/organizations/")
  ) {
    const body = new URLSearchParams(String(init?.body));
    assert.match(body.get("code_verifier")!, /^[\w-]{43}$/);
    return json({
      ...access("teams"),
      scope: (denyTeamsMessageScope
        ? teamsScopes.slice(0, 2)
        : teamsScopes
      ).join(" "),
    });
  }
  if (url.host === "login.microsoftonline.com")
    return json({ ...access("outlook"), scope: "Mail.ReadBasic" });
  if (url.host === "test.salesforce.com")
    return json({
      ...access("salesforce"),
      instance_url: unsafeSalesforce
        ? "https://business.salesforce.com.example.invalid"
        : "https://company.sandbox.my.salesforce.com",
      id: "https://test.salesforce.com/id/00D012345678901/x",
    });
  if (pathname === "/api/oauth.v2.access")
    return json({
      ok: true,
      access_token: tokenFor("slack"),
      team: { id: "T100" },
    });
  if (url.host === "api.notion.com") {
    authenticate("notion");
    if (pathname === "/v1/search") {
      assert.equal(JSON.parse(String(init?.body)).filter.value, "page");
      return json({ results: [notionPage], has_more: false });
    }
    if (pathname === `/v1/pages/${pageId}`) return json(notionPage);
    if (pathname === `/v1/blocks/${pageId}/children`)
      return json({
        results: [
          {
            type: "paragraph",
            paragraph: {
              rich_text: [{ plain_text: "Returns require an order number." }],
            },
          },
        ],
      });
  }
  if (url.host === "gmail.googleapis.com") {
    authenticate("gmail");
    if (pathname.endsWith("/profile"))
      return json({ emailAddress: "private-mailbox@example.test" });
    if (pathname.endsWith("/labels"))
      return json({
        labels: [
          { id: "Label_1", name: "Customer feedback", type: "user" },
          { id: "INBOX", name: "INBOX", type: "system" },
        ],
      });
    if (pathname.endsWith("/messages")) {
      assert.equal(url.searchParams.get("labelIds"), "Label_1");
      assert.equal(url.searchParams.has("q"), false);
      return json({ messages: [{ id: "msg_1" }] });
    }
    if (pathname.endsWith("/messages/msg_1")) {
      assert.equal(url.searchParams.get("format"), "metadata");
      assert.equal(url.searchParams.get("metadataHeaders"), "Subject");
      return json({
        id: "msg_1",
        labelIds: ["Label_1"],
        internalDate: "1796090400000",
        payload: {
          headers: [{ name: "Subject", value: "Recurring setup question" }],
          body: "NEVER_STORE_MAIL_BODY",
        },
      });
    }
  }
  if (
    url.host === "graph.microsoft.com" &&
    (pathname.endsWith("/joinedTeams") || pathname.startsWith("/v1.0/teams/"))
  ) {
    authenticate("teams");
    const path = decodeURIComponent(pathname);
    const channels = `/v1.0/teams/${teamId}/channels`;
    if (path.endsWith("/joinedTeams"))
      return json({ value: [{ id: teamId, displayName: "Operations" }] });
    if (path === channels)
      return json({ value: [teamsChannel, privateTeamsChannel] });
    if (path === `${channels}/${privateTeamsChannel.id}`)
      return json(privateTeamsChannel);
    if (path === `${channels}/${teamsChannel.id}`) return json(teamsChannel);
    if (path === `${channels}/${teamsChannel.id}/messages`) {
      assert.equal(url.searchParams.get("$top"), "15");
      const message = {
        id: "1796035500000",
        messageType: "message",
        createdDateTime: "2026-11-30T12:15:00Z",
        from: { user: { id: "user-fixture" } },
        body: {
          contentType: "html",
          content:
            "<p>Use the shipping checklist &amp; confirm pickup.</p><script>NEVER_STORE_SCRIPT</script>",
        },
        webUrl: "https://teams.microsoft.com/l/message/test/1796035500000",
      };
      return json({
        value: [
          message,
          {
            ...message,
            id: "1796035500001",
            from: null,
            body: { contentType: "text", content: "NEVER_STORE_BOT" },
          },
          {
            ...message,
            id: "1796035500002",
            deletedDateTime: "2026-11-30T12:16:00Z",
          },
        ],
      });
    }
  }
  if (url.host === "graph.microsoft.com") {
    authenticate("outlook");
    assert.equal(headers.get("Prefer"), 'IdType="ImmutableId"');
    if (pathname.endsWith("/mailFolders"))
      return json({
        value: [{ id: folderId, displayName: "Customer issues" }],
      });
    if (decodeURIComponent(pathname).endsWith(`/mailFolders/${folderId}`))
      return json({ id: folderId });
    if (
      decodeURIComponent(pathname).endsWith(`/mailFolders/${folderId}/messages`)
    ) {
      assert.equal(
        url.searchParams.get("$select"),
        "id,subject,receivedDateTime,webLink",
      );
      return json({
        value: [
          {
            id: "immutable_msg1",
            subject: "Delivery instructions",
            receivedDateTime: "2026-11-30T12:15:00Z",
            body: "NEVER_STORE_MAIL_BODY",
          },
        ],
      });
    }
  }
  if (url.host === "slack.com") {
    authenticate("slack");
    if (pathname === "/api/users.conversations")
      return json({
        ok: true,
        channels: [
          channel,
          { ...channel, id: "C200", name: "private", is_private: true },
        ],
      });
    if (pathname === "/api/conversations.info")
      return json({
        ok: true,
        channel:
          url.searchParams.get("channel") === "C100"
            ? channel
            : { ...channel, id: "C200", is_private: true },
      });
    if (pathname === "/api/conversations.history") {
      assert.equal(url.searchParams.get("channel"), "C100");
      return json({
        ok: true,
        messages: [
          { ts: "1796090400.123", text: "Route refund requests to support." },
          {
            ts: "1796090400.456",
            bot_id: "B1",
            text: "NEVER_STORE_BOT_MESSAGE",
          },
        ],
      });
    }
  }
  if (url.host === "company.sandbox.my.salesforce.com") {
    authenticate("salesforce");
    assert.match(
      url.searchParams.get("q")!,
      /FROM Opportunity WHERE IsClosed = true/,
    );
    return json({
      records: [
        {
          Id: "006012345678901234",
          Name: "Sandbox trial",
          IsClosed: true,
          IsWon: false,
          StageName: "Closed Lost",
          CloseDate: "2026-11-30",
        },
      ],
    });
  }
  throw new Error(
    "Unexpected workspace connector fixture request: " + url.host + pathname,
  );
};

async function run() {
  assert.ok(
    ["localhost", "127.0.0.1", "[::1]"].includes(
      new URL(process.env.DATABASE_URL!).hostname,
    ),
  );
  Object.assign(process.env, {
    UPBI_BASE_URL: origin,
    BETTER_AUTH_SECRET: "local-connector-fixture-secret-not-a-real-secret",
    SALESFORCE_ENVIRONMENT: "sandbox",
  });
  for (const name of [
    "NOTION",
    "GMAIL",
    "OUTLOOK",
    "TEAMS_SOURCE",
    "SLACK_SOURCE",
    "SALESFORCE",
  ]) {
    process.env[name + "_CLIENT_ID"] = "fixture-client";
    process.env[name + "_CLIENT_SECRET"] = "fixture-secret";
  }
  const brain = await transaction((db) =>
    startCompany(db, origin, actor, { name: "Connector fixture" }),
  );
  const connect = async (provider: ResourceProvider | "salesforce") => {
    const auth = new URL(
      await transaction((db) => beginConnection(db, brain, actor, provider)),
    );
    assert.equal(
      auth.searchParams.get("redirect_uri"),
      `${origin}/api/source-connections/${provider}/callback`,
    );
    if (["gmail", "outlook", "salesforce", "teams"].includes(provider))
      assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
    if (provider === "notion")
      assert.equal(auth.searchParams.get("owner"), "user");
    if (provider === "outlook")
      assert.equal(
        auth.searchParams.get("scope"),
        `${outlookScope} offline_access`,
      );
    if (provider === "teams") {
      assert.equal(auth.pathname, "/organizations/oauth2/v2.0/authorize");
      assert.deepEqual(auth.searchParams.get("scope")?.split(" "), [
        ...teamsScopes.map((scope) => `https://graph.microsoft.com/${scope}`),
        "offline_access",
      ]);
    }
    return finishConnection(
      provider,
      actor,
      auth.searchParams.get("state")!,
      "fixture-code",
    );
  };
  for (const provider of ["notion", "gmail", "outlook", "slack"] as const) {
    assert.equal((await connect(provider)).connected, true);
  }
  denyTeamsMessageScope = true;
  assert.equal((await connect("teams")).connected, false);
  denyTeamsMessageScope = false;
  assert.equal((await connect("teams")).connected, true);
  unsafeSalesforce = true;
  assert.equal((await connect("salesforce")).connected, false);
  unsafeSalesforce = false;
  assert.equal((await connect("salesforce")).connected, true);
  const choices = [
    {
      provider: "notion",
      kind: "notion-pages",
      resource: pageId,
      text: "Returns require an order number",
    },
    {
      provider: "gmail",
      kind: "gmail-label",
      resource: "Label_1",
      text: "Recurring setup question",
    },
    {
      provider: "outlook",
      kind: "outlook-folder",
      resource: folderId,
      text: "Delivery instructions",
    },
    {
      provider: "slack",
      kind: "slack-channel",
      resource: "C100",
      text: "Route refund requests to support",
    },
    {
      provider: "teams",
      kind: "teams-channel",
      resource: teamsSelection(teamsChannel.id),
      text: "Use the shipping checklist & confirm pickup.",
    },
  ] as const satisfies {
    provider: ResourceProvider;
    kind: ResourceImport;
    resource: string;
    text: string;
  }[];
  for (const { provider, kind, resource } of choices) {
    const { tokens } = await transaction((db) =>
      connectionToken(db, brain, actor, provider),
    );
    assert.deepEqual(
      (await sourceResources(provider, tokens.access, "")).resources.map(
        ({ id }) => id,
      ),
      [resource],
    );
    assert.deepEqual(
      await importSource(brain, actor, provider, [], undefined, {
        kind,
        resourceId: resource,
      }),
      { checked: 1, pending: 1 },
    );
    assert.equal(
      (
        await importSource(brain, actor, provider, [], undefined, {
          kind,
          resourceId: resource,
        })
      ).pending,
      0,
    );
  }
  await assert.rejects(
    importSource(brain, actor, "gmail", [], undefined, {
      kind: "gmail-label",
      resourceId: "INBOX",
    }),
    { status: 422 },
  );
  await assert.rejects(
    importSource(brain, actor, "slack", [], undefined, {
      kind: "slack-channel",
      resourceId: "C200",
    }),
    { status: 422 },
  );
  const beforePrivateTeams = calls.length;
  await assert.rejects(
    importSource(brain, actor, "teams", [], undefined, {
      kind: "teams-channel",
      resourceId: teamsSelection(privateTeamsChannel.id),
    }),
    { status: 422 },
  );
  assert.ok(
    calls
      .slice(beforePrivateTeams)
      .every((url) => !url.pathname.endsWith("/messages")),
  );
  await assert.rejects(
    importSource(brain, actor, "drive", [], undefined, {
      kind: "slack-channel",
      resourceId: "C100",
    }),
    { status: 400 },
  );
  assert.equal(
    (
      await importSource(brain, actor, "salesforce", [], undefined, {
        kind: "salesforce-outcomes",
      })
    ).pending,
    1,
  );
  const review = await transaction((db) => snapshot(db, brain, actor), true);
  for (const { text } of choices) {
    const finding = review.records.find((record) =>
      record.value.includes(text),
    );
    assert.equal(finding?.visibility, "private");
    assert.equal(finding?.findings[0].status, "pending");
  }
  assert.ok(
    review.records.some(
      (record) =>
        record.visibility === "private" && record.value.includes("Closed lost"),
    ),
  );
  assert.doesNotMatch(JSON.stringify(review), /NEVER_STORE|private-mailbox/);
  await transaction((db) =>
    saveImportSchedule(
      db,
      brain,
      actor,
      "notion",
      { kind: "notion-pages", resourceId: pageId },
      "daily",
    ),
  );
  await transaction((db) =>
    saveImportSchedule(
      db,
      brain,
      actor,
      "teams",
      { kind: "teams-channel", resourceId: teamsSelection(teamsChannel.id) },
      "weekly",
    ),
  );
  await pool().query(
    "UPDATE source_import_schedules SET next_run_at=now()-interval '1 minute' WHERE brain=$1",
    [brain],
  );
  assert.deepEqual(await runScheduledImports(), { completed: 2, failed: 0 });
  const schedules = await transaction(
    (db) => listImportSchedules(db, brain, actor),
    true,
  );
  assert.deepEqual(
    schedules.map((schedule) => schedule.pending),
    [0, 0],
  );
  assert.ok(calls.every((url) => !url.hostname.endsWith("example.invalid")));
  console.log(
    "PASS Notion, Gmail, Outlook, Salesforce, Slack and Teams OAuth fixtures, selected resources, private review, replay and scheduled imports.",
  );
}

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    globalThis.fetch = savedFetch;
    await pool().end();
  });
