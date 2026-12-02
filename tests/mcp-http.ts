import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { Pool } from "pg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { connectAssistant } from "../clients/assistant/cli";
import { authorizeCLI } from "../clients/assistant/oauth";
import {
  GET as oauthGET,
  POST as oauthPOST,
} from "../app/api/auth/[...all]/route";
import { GET as authorizationMetadata } from "../app/.well-known/oauth-authorization-server/api/auth/route";
import { GET as resourceMetadata } from "../app/.well-known/oauth-protected-resource/mcp/route";
import { GET as mcpGET, POST as mcpPOST } from "../app/mcp/route";
import { migrate } from "../scripts/migrate";
import { pool, transaction } from "../server/db";
import { actorForUser, resourceAccess, userSession } from "../server/auth";
import {
  decideConsent,
  grantOptions,
  registerAssistant,
  revokeConsent,
} from "../server/auth/consent";
import { ensureRecord, snapshot, startCompany } from "../server/website/store";
import { beginConnection, finishConnection } from "../server/connections/oauth";
import { reviewItem } from "../server/items";

// The network listener dispatches to UPBI's real Next route handlers. The fixture
// owns only the email delivery, owner choices and workspace records. The client
// discovers the issuer and exchanges its code through actual HTTP connections.
async function main() {
  const database = new URL(process.env.DATABASE_URL!);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(database.hostname))
    throw new Error("MCP HTTP acceptance requires local PostgreSQL.");
  const admin = new Pool({ connectionString: database.href });
  const dbName = "upbi_mcp_" + randomUUID().replaceAll("-", "");
  let origin = "",
    delivered = "";
  const clients: Client[] = [];
  const requests: string[] = [];
  const negotiated = new Set<string>();
  const mcpStatuses: number[] = [];
  const originalFetch = globalThis.fetch;
  const http = createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url || "/", origin);
      const bytes = [];
      for await (const part of incoming) bytes.push(Buffer.from(part));
      const headers = new Headers();
      for (const [k, value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value))
          for (const item of value) headers.append(k, item);
        else if (value !== undefined) headers.set(k, value);
      }
      const body = Buffer.concat(bytes).toString();
      const req = new Request(url, {
        method: incoming.method,
        headers,
        ...(body ? { body } : {}),
      });
      let response: Response;
      if (url.pathname === "/mcp") {
        const version = req.headers.get("mcp-protocol-version");
        if (version) negotiated.add(version);
        if (body) {
          const rpc = JSON.parse(body);
          if (typeof rpc.method === "string") requests.push(rpc.method);
        }
        response =
          incoming.method === "POST" ? await mcpPOST(req) : await mcpGET();
        if (body) mcpStatuses.push(response.status);
      } else if (url.pathname.startsWith("/api/auth/"))
        response = await (incoming.method === "POST" ? oauthPOST : oauthGET)(
          req,
        );
      else if (
        [
          "/.well-known/oauth-protected-resource/mcp",
          "/.well-known/oauth-protected-resource",
        ].includes(url.pathname)
      )
        response = await resourceMetadata();
      else if (
        url.pathname === "/.well-known/oauth-authorization-server/api/auth"
      )
        response = await authorizationMetadata(req);
      else response = new Response(null, { status: 404 });
      outgoing.statusCode = response.status;
      response.headers.forEach((v, k) => {
        if (k !== "set-cookie") outgoing.setHeader(k, v);
      });
      if (response.headers.getSetCookie().length)
        outgoing.setHeader("set-cookie", response.headers.getSetCookie());
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      outgoing.writeHead(500).end("Fixture transport failed.");
    }
  });
  await admin.query("CREATE DATABASE " + dbName);
  try {
    database.pathname = "/" + dbName;
    process.env.DATABASE_URL = database.href;
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    origin = "http://127.0.0.1:" + (http.address() as { port: number }).port;
    const endpoint = new URL("/mcp", origin);
    Object.assign(process.env, {
      UPBI_BASE_URL: origin,
      BETTER_AUTH_SECRET: randomBytes(40).toString("base64url"),
      RESEND_API_KEY: "mail-fixture",
      UPBI_MCP_WRITES: "1",
      HUBSPOT_CLIENT_ID: "hubspot-mcp-fixture",
      HUBSPOT_CLIENT_SECRET: "hubspot-mcp-fixture-secret",
    });
    globalThis.fetch = async (input, init) => {
      const parsed = new URL(
        input instanceof Request ? input.url : String(input),
      );
      if (parsed.href === "https://api.resend.com/emails") {
        const message = JSON.parse(String(init?.body));
        delivered = message.text.split("\n\n")[1];
        return Response.json({ id: "fixture" });
      }
      if (parsed.origin === "https://api.hubapi.com") {
        const segment = {
          listId: "9",
          name: "UPBI Test - Chambers",
          objectTypeId: "0-2",
        };
        if (parsed.pathname === "/oauth/2026-03/token")
          return Response.json({
            access_token: "hubspot-mcp-token",
            refresh_token: "hubspot-mcp-refresh",
            expires_in: 3600,
            hub_id: 123,
          });
        assert.equal(
          new Headers(init?.headers).get("Authorization"),
          "Bearer hubspot-mcp-token",
        );
        if (parsed.pathname === "/crm/lists/2026-09/search")
          return Response.json({ lists: [segment] });
        if (parsed.pathname === "/crm/lists/2026-09/9")
          return Response.json({ list: segment });
        if (parsed.pathname === "/crm/lists/2026-09/9/memberships")
          return Response.json({ results: [{ recordId: "14" }] });
        if (parsed.pathname === "/crm/objects/2026-03/companies/batch/read") {
          assert.deepEqual(JSON.parse(String(init?.body)).inputs, [
            { id: "14" },
          ]);
          return Response.json({
            status: "COMPLETE",
            results: [{ id: "14", properties: { name: "Fixture chamber" } }],
          });
        }
        throw new Error("Unexpected HubSpot fixture request");
      }
      if (parsed.hostname !== "127.0.0.1")
        throw new Error("The MCP test uses loopback endpoints only.");
      return originalFetch(input, init);
    };
    await migrate();

    const challenge = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(challenge.status, 401);
    const emptyProbe = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "",
    });
    assert.equal(emptyProbe.status, 401);
    assert.ok(
      challenge.headers
        .get("www-authenticate")
        ?.includes(
          'resource_metadata="' +
            origin +
            '/.well-known/oauth-protected-resource/mcp"',
        ),
    );
    const discovery = await fetch(
      origin + "/.well-known/oauth-protected-resource/mcp",
    ).then((r) => r.json());
    assert.equal(discovery.resource, endpoint.href);
    assert.deepEqual(discovery.authorization_servers, [origin + "/api/auth"]);
    const browserHost = new Client({ name: "discovery-fixture", version: "1" });
    clients.push(browserHost);
    await browserHost.connect(new StreamableHTTPClientTransport(endpoint));
    const descriptions = (await browserHost.listTools()).tools;
    assert.deepEqual(
      descriptions.find((t) => t.name === "get_context")?._meta
        ?.securitySchemes,
      [{ type: "oauth2", scopes: ["brain:read"] }],
    );
    assert.deepEqual(
      descriptions.find((t) => t.name === "start_scan")?._meta?.securitySchemes,
      [{ type: "oauth2", scopes: ["brain:read", "scan:write"] }],
    );
    await assert.rejects(
      browserHost.callTool({ name: "get_context", arguments: {} }),
    );
    assert.equal(mcpStatuses.at(-1), 401);
    const email = "owner@example.invalid";
    assert.equal(
      (
        await fetch(origin + "/api/auth/sign-in/magic-link", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ email, callbackURL: "/workspace" }),
        })
      ).status,
      200,
    );
    assert.ok(delivered);
    const login = await fetch(delivered, { redirect: "manual" });
    const cookie = login.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const ownerHeaders = new Headers({ cookie, origin });
    const owner = await userSession(ownerHeaders);
    assert.ok(owner);
    const actor = actorForUser(owner.user.id);
    const brain = await transaction((db) =>
      startCompany(db, origin, actor, { name: "Local MCP fixture company" }),
    );
    const available = await grantOptions(actor);
    const selected = available[0].records[0].id;
    const hidden = await transaction(async (db) => {
      const {
        rows: [record],
      } = await db.query(
        "SELECT source_id FROM knowledge WHERE brain=$1 AND id=$2",
        [brain, selected],
      );
      return ensureRecord(
        db,
        brain,
        "integration-fixture",
        "Fact",
        "Unshared policy",
        "Unshared approval detail",
        record.source_id,
        true,
      );
    });
    const chatgptCallback =
      "https://chatgpt.com/connector_platform_oauth_redirect";
    const portable = await registerAssistant(
      ownerHeaders,
      "ChatGPT",
      chatgptCallback,
      true,
    );
    assert.equal(portable.token_endpoint_auth_method, "none");
    assert.ok(!portable.client_secret);
    assert.deepEqual(portable.redirect_uris, [chatgptCallback]);
    const confidential = await registerAssistant(
      ownerHeaders,
      "ChatGPT",
      chatgptCallback,
    );
    assert.equal(confidential.token_endpoint_auth_method, "client_secret_post");
    assert.ok(confidential.client_secret);
    const first = await registerAssistant(
      ownerHeaders,
      "Reference CLI",
      "http://127.0.0.1/oauth/callback",
    );
    const second = await registerAssistant(
      ownerHeaders,
      "Reference CLI",
      "http://127.0.0.1/oauth/callback",
    );
    assert.notEqual(first.client_id, second.client_id);
    assert.ok(
      !first.client_secret,
      "Public native registrations have no secret",
    );

    async function grant(clientId: string, scopes: string[], ids: string[]) {
      const token = await authorizeCLI(
        endpoint,
        clientId,
        scopes.join(" "),
        async (authorizeURL) => {
          const authorized = await fetch(authorizeURL, {
            headers: { cookie, accept: "text/html" },
            redirect: "manual",
          });
          let destHeader = authorized.headers.get("location");
          if (!destHeader) {
            const issue = await authorized.json().catch(() => ({}));
            // The issuer returns the next navigation as JSON for a fetch client.
            if (
              authorized.ok &&
              issue.redirect === true &&
              typeof issue.url === "string"
            )
              destHeader = issue.url;
            else
              throw new Error(
                "OAuth authorize HTTP " +
                  authorized.status +
                  " " +
                  String(issue.error || issue.code || "") +
                  " " +
                  String(
                    issue.error_description ||
                      issue.message ||
                      Object.keys(issue).join(","),
                  ).slice(0, 220),
              );
          }
          const page = new URL(destHeader!, origin);
          assert.equal(
            page.pathname,
            "/consent",
            "Authorization should reach the owner's consent page",
          );
          const form = new FormData();
          for (const [name, value] of Object.entries({
            query: page.searchParams.toString(),
            decision: "approve",
            brain,
            days: "14",
          }))
            form.set(name, value);
          const options = (await grantOptions(actor)).find(
            (b) => b.id === brain,
          )!;
          for (const rid of ids) {
            const choice = options.records.find((r) => r.id === rid);
            assert.ok(choice);
            form.append("record", rid);
            form.set("revision:" + rid, String(choice.revision));
          }
          scopes.forEach((s) => form.append("scope", s));
          const dest = await decideConsent(ownerHeaders, form);
          assert.equal((await fetch(dest)).status, 200);
        },
      );
      const client = await connectAssistant(endpoint, token);
      clients.push(client);
      const auth = await resourceAccess(
        new Request(endpoint, {
          headers: { authorization: "Bearer " + (await token()) },
        }),
      );
      return { client, token, id: auth.id };
    }
    async function call(
      client: Client,
      name: string,
      args: Record<string, unknown> = {},
    ) {
      const result = await client.callTool({ name, arguments: args });
      assert.notEqual(result.isError, true, "Tool should succeed: " + name);
      assert.ok(Array.isArray(result.content));
      assert.equal(result.content[0].type, "text");
      return JSON.parse(String(result.content[0].text));
    }
    const rights = [
      "brain:read",
      "memory:read",
      "memory:write",
      "skill:read",
      "skill:propose",
    ];
    const author = await grant(first.client_id, rights, [selected]);
    const reader = await grant(
      second.client_id,
      ["brain:read", "memory:read", "skill:read"],
      [selected],
    );
    const tools = (await author.client.listTools()).tools.map((v) => v.name);
    assert.ok(
      tools.includes("get_context") &&
        tools.includes("save_memory") &&
        tools.includes("propose_skill"),
    );
    assert.ok(
      !(await reader.client.listTools()).tools.some(
        (v) => v.name === "save_memory",
      ),
    );
    const records = await call(author.client, "get_context");
    assert.deepEqual(
      records.items.map((v: { id: string }) => v.id),
      [selected],
    );
    assert.ok(!JSON.stringify(records).includes("Unshared approval detail"));
    const url = new URL(
      await transaction((db) =>
        beginConnection(db, brain, actor, "hubspot", true),
      ),
    );
    assert.equal(
      (
        await finishConnection(
          "hubspot",
          actor,
          url.searchParams.get("state")!,
          "hubspot-code",
        )
      ).connected,
      true,
    );
    const scoped = await grant(
      first.client_id,
      ["source:hubspot-segments"],
      [],
    );
    const listTool = "list_hubspot_company_segments",
      importTool = "import_hubspot_company_segment";
    assert.ok(
      !(await reader.client.listTools()).tools.some(
        (item) => item.name === importTool,
      ),
    );
    assert.equal(
      (
        await reader.client.callTool({
          name: listTool,
          arguments: { query: "Chambers" },
        })
      ).isError,
      true,
    );
    assert.equal(
      (
        await reader.client.callTool({
          name: importTool,
          arguments: { segmentId: "9", requestId: randomUUID() },
        })
      ).isError,
      true,
    );
    const found = await call(scoped.client, listTool, { query: "Chambers" });
    assert.deepEqual(found.segments, [
      { id: "9", name: "UPBI Test - Chambers" },
    ]);
    const importArgs = {
      segmentId: found.segments[0].id,
      requestId: randomUUID(),
    };
    const seeded = await call(scoped.client, importTool, importArgs);
    assert.deepEqual(seeded, {
      checked: 1,
      pending: 2,
      segment: "UPBI Test - Chambers",
    });
    assert.deepEqual(await call(scoped.client, importTool, importArgs), seeded);
    const brainState = await transaction(
      (db) => snapshot(db, brain, actor),
      true,
    );
    const icps = brainState.records.filter((item) => item.kind === "ICP");
    assert.equal(icps.length, 1);
    assert.match(icps[0].value, /1 company observed/);
    assert.equal(icps[0].approved, false);
    assert.ok(
      brainState.sourceRelationships?.some((row) => row.from === icps[0].id),
    );
    assert.ok(
      !(await grantOptions(actor))
        .find((option) => option.id === brain)
        ?.records.some((item) => item.id === icps[0].id),
    );
    await revokeConsent(owner.user.id, scoped.id);
    console.log(
      "PASS a scoped MCP client creates one pending ICP from a HubSpot segment, preserves retry idempotency, and requires explicit source access.",
    );
    assert.equal(
      (
        await author.client.callTool({
          name: "get_context",
          arguments: { id: hidden },
        })
      ).isError,
      true,
    );
    const memory = {
      title: "Draft order",
      value: "Ask about pickup time.",
      source: "Local assistant conversation fixture",
      requestId: randomUUID(),
    };
    const saved = await call(author.client, "save_memory", memory);
    assert.equal(saved.visibility, "private");
    assert.deepEqual(await call(author.client, "save_memory", memory), saved);
    assert.equal(
      (await call(author.client, "recall_memory", { id: saved.id })).items[0]
        .value,
      memory.value,
    );
    assert.deepEqual((await call(reader.client, "recall_memory")).items, []);
    assert.equal(
      (await reader.client.callTool({ name: "save_memory", arguments: memory }))
        .isError,
      true,
    );
    const markdown =
      "---\nname: order-review\ndescription: Check an approved offering before answering.\n---\nRead upbi:record/" +
      selected +
      " before answering.";
    const proposal = await call(author.client, "propose_skill", {
      title: "Order review",
      source: "Company operations fixture",
      value: markdown,
      recordRefs: [selected],
      requestId: randomUUID(),
    });
    assert.equal(proposal.status, "pending");
    assert.deepEqual((await call(author.client, "list_skills")).items, []);
    await transaction((db) =>
      reviewItem(db, { brain, actor }, proposal.proposalId, true),
    );
    assert.deepEqual(
      (await call(author.client, "list_skills")).items,
      [],
      "A new approved record requires an explicit audience",
    );
    const updated = await grant(first.client_id, rights, [
      selected,
      proposal.id,
    ]);
    assert.equal(
      (await call(updated.client, "get_skill", { id: proposal.id })).items[0]
        .value,
      markdown,
    );
    assert.equal(
      (
        await reader.client.callTool({
          name: "get_skill",
          arguments: { id: proposal.id },
        })
      ).isError,
      true,
    );
    const cli = await promisify(execFile)(
      process.execPath,
      [
        "--import",
        "tsx",
        "clients/assistant/cli.ts",
        "call",
        "get_context",
        "{}",
      ],
      {
        env: {
          ...process.env,
          UPBI_MCP_URL: endpoint.href,
          UPBI_MCP_TOKEN: await updated.token(),
        },
        maxBuffer: 2_000_000,
      },
    );
    assert.deepEqual(
      JSON.parse(cli.stdout).items.map((v: { id: string }) => v.id),
      [selected],
    );
    await revokeConsent(owner.user.id, author.id);
    await revokeConsent(owner.user.id, updated.id);
    for (const current of [author.client, updated.client]) {
      await assert.rejects(current.listTools());
      assert.equal(
        mcpStatuses.at(-1),
        401,
        "A revoked client's very next HTTP request must be rejected",
      );
    }
    assert.equal(
      (await call(reader.client, "get_context")).items[0].id,
      selected,
    );
    for (const method of [
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ])
      assert.ok(requests.includes(method));
    assert.ok(negotiated.size);
    console.log(
      "Passed MCP " +
        [...negotiated].join(", ") +
        " over Streamable HTTP and the standalone CLI. Verified S256 consent, tool listing, record filtering, memory privacy and replay, Skill proposal/review/sharing, and immediate HTTP 401 after revocation while a second grant worked. Owner choices and mail are local fixtures.",
    );
  } finally {
    await Promise.allSettled(clients.map((c) => c.close()));
    globalThis.fetch = originalFetch;
    http.closeAllConnections();
    if (http.listening)
      await new Promise<void>((done) => http.close(() => done()));
    await pool().end();
    try {
      await admin.query("DROP DATABASE " + dbName + " WITH (FORCE)");
    } finally {
      await admin.end();
    }
  }
}
main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : "MCP HTTP verification failed.",
  );
  process.exitCode = 1;
});
