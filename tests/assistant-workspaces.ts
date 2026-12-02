import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { Pool } from "pg";
import { migrate } from "../scripts/migrate";
import { type Db, pool, transaction } from "../server/db";
import { HttpError, hash, secret } from "../server/common";
import { type Access, readItems, skillMetadata } from "../server/items";
import { actorForUser, capabilities } from "../server/auth/settings";
import { invoke } from "../server/assistant";
import { change } from "../server/management";
import { evidence } from "../server/ingestion";
import { startCompany, ensureRecord, scanNext } from "../server/website/store";
import { extractPage, type WebsitePage } from "../server/website/extract";
import {
  connectCloud,
  deliverRevocations,
  pairingCode,
  synchronize,
} from "../server/sync";
import { POST as syncRoute } from "../app/api/sync/[op]/route";

const selfOrigin = "http://127.0.0.1:4498";
const cloudActor = actorForUser("fixture-cloud-owner");
const selfUser = "fixture-self-owner";
const selfActor = actorForUser(selfUser);
const memoryInput = {
  title: "Dock handoff",
  value: "Check the delivery slot first.",
  source: "Owner conversation fixture",
};
const trace = (text: string) => console.log("PASS " + text);
const reason = (status: number) => (e: unknown) =>
  e instanceof HttpError && e.status === status;
const requestId = () => randomUUID();
type ToolResult = {
  id?: string;
  proposalId?: string;
  status?: string;
  items?: Record<string, any>[];
  [key: string]: any;
};

async function tool(
  g: Access,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResult> {
  return (await invoke(g, name, {
    requestId: requestId(),
    ...args,
  })) as ToolResult;
}

async function withReplica<T>(
  connection: Pool,
  op: (db: Db) => Promise<T>,
): Promise<T> {
  const db = await connection.connect();
  try {
    await db.query("BEGIN");
    const result = await op(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

// The identity suite obtains real OAuth tokens. This suite inserts independently scoped
// consent rows so that its tool calls exercise the production consent and record checks.
async function grant(
  db: Db,
  brain: string,
  client: string,
  recordIds: string[],
  scopes = Object.keys(capabilities),
  userId = selfUser,
): Promise<Access> {
  const actor = actorForUser(userId);
  const id = randomUUID();
  await db.query(
    'INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,$1,$2,true) ON CONFLICT DO NOTHING',
    [userId, userId + "@example.invalid"],
  );
  await db.query(
    'INSERT INTO "oauthClient"(id,"clientId",name,"redirectUris") VALUES($1,$1,$1,$2) ON CONFLICT DO NOTHING',
    [client, JSON.stringify(["https://assistant.example.org/callback"])],
  );
  await db.query(
    "INSERT INTO assistant_consents(id,brain,user_id,actor,client_id,scopes,record_ids,expires_at,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '1 hour',$8)",
    [id, brain, userId, actor, client, scopes, recordIds, hash(id)],
  );
  return { id, brain, actor, clientId: client, scopes, recordIds };
}

const own = (brain: string, body: Record<string, unknown>) =>
  transaction((db) => change(db, brain, selfActor, body));
const createBrain = (label: string) =>
  transaction((db) => startCompany(db, selfOrigin, selfActor, { name: label }));
const consent = (
  brain: string,
  client: string,
  records: string[],
  scopes?: string[],
) => transaction((db) => grant(db, brain, client, records, scopes));
const markdown = (ref: string, note = "Check availability.") =>
  [
    "---",
    "name: confirm-order",
    "description: Confirm a catering order.",
    "---",
    note,
    "Review [the kitchen](upbi:record/" + ref + ").",
  ].join("\n");

async function approvedLocation(db: Db, brain: string) {
  const source = await evidence(
    db,
    brain,
    "Approved menu fixture",
    "Market Kitchen serves groups.",
    false,
  );
  const record = await ensureRecord(
    db,
    brain,
    "market-kitchen",
    "Location",
    "Market Kitchen",
    "Market Kitchen",
    source,
    true,
  );
  return { source, record };
}

async function checkMemoriesAndSkills() {
  const brain = await createBrain("Assistant permissions fixture");
  const { record } = await transaction((db) => approvedLocation(db, brain));
  const first = await consent(brain, "assistant-one", [brain, record]);
  const second = await consent(brain, "assistant-two", [brain, record]);
  const third = await consent(
    brain,
    "reader-three",
    [],
    ["brain:read", "memory:read", "skill:read"],
  );
  const privateSave = await tool(first, "save_memory", memoryInput);
  assert.equal(privateSave.visibility, "private");
  assert.equal(
    (await tool(first, "recall_memory", { id: privateSave.id })).items?.length,
    1,
  );
  await assert.rejects(
    tool(second, "recall_memory", { id: privateSave.id }),
    reason(404),
  );
  assert.deepEqual(
    (await tool(second, "recall_memory", { query: memoryInput.value })).items,
    [],
  );
  await own(brain, {
    action: "share-memory",
    itemId: privateSave.id,
    clientIds: [second.clientId],
  });
  assert.equal(
    (await tool(second, "recall_memory", { id: privateSave.id })).items?.length,
    1,
  );
  await assert.rejects(
    tool(third, "recall_memory", { id: privateSave.id }),
    reason(404),
  );
  const company = await tool(first, "save_memory", {
    ...memoryInput,
    title: "Company memory",
    visibility: "company",
  });
  assert.equal(company.status, "pending");
  const named = await consent(
    brain,
    "named-reader",
    [company.id!],
    ["brain:read", "memory:read"],
  );
  await assert.rejects(
    tool(named, "recall_memory", { id: company.id }),
    reason(404),
  );
  await own(brain, {
    action: "review",
    proposalId: company.proposalId,
    accept: true,
  });
  assert.equal(
    (await tool(named, "recall_memory", { id: company.id })).items?.[0].title,
    "Company memory",
  );
  await assert.rejects(
    tool(second, "recall_memory", { id: company.id }),
    reason(404),
  );
  const collection = (await own(brain, {
    action: "collection",
    writer: first.clientId,
    title: "Dispatch",
    audience: [first.clientId, second.clientId],
  })) as { id: string };
  const team = {
    ...memoryInput,
    visibility: "team",
    collectionId: collection.id,
  };
  const shared = await tool(first, "save_memory", team);
  assert.equal(shared.status, "saved");
  assert.equal(
    (await tool(second, "recall_memory", { id: shared.id })).items?.length,
    1,
  );
  await assert.rejects(
    tool(third, "recall_memory", { id: shared.id }),
    reason(404),
  );
  await assert.rejects(tool(second, "save_memory", team), reason(403));
  await own(brain, { action: "forget", itemId: privateSave.id, revision: 2 });
  await assert.rejects(
    tool(first, "recall_memory", { id: privateSave.id }),
    reason(404),
  );
  trace(
    "Private memory recall and explicit sharing, owner-reviewed company memory, delegated team memory, and forgetting",
  );

  const skill = await tool(first, "propose_skill", {
    title: "Confirm order",
    value: markdown(record),
    source: "Dispatch manual fixture",
  });
  assert.equal(skill.status, "pending");
  const full = await consent(
    brain,
    "skill-reader",
    [skill.id!, record],
    ["brain:read", "skill:read"],
  );
  const limited = await consent(
    brain,
    "skill-without-source",
    [skill.id!],
    ["brain:read", "skill:read"],
  );
  assert.deepEqual((await tool(full, "list_skills")).items, []);
  await own(brain, {
    action: "review",
    proposalId: skill.proposalId,
    accept: true,
  });
  const item = (await tool(full, "get_skill", { id: skill.id })).items?.[0];
  assert.equal(item?.value, markdown(record));
  assert.equal(item?.revision, 1);
  assert.deepEqual((await tool(limited, "list_skills")).items, []);
  await assert.rejects(
    tool(limited, "get_skill", { id: skill.id }),
    reason(404),
  );
  const writer = await consent(brain, "skill-editor", [skill.id!, record]);
  const revision = {
    title: "Confirm order",
    value: markdown(record, "Confirm the kitchen lead."),
    source: "Revised dispatch manual",
    itemId: skill.id,
    baseRevision: 1,
  };
  const revisionTwo = await tool(writer, "propose_skill", revision);
  const competing = await tool(writer, "propose_skill", {
    ...revision,
    value: markdown(record, "Check the room first."),
  });
  assert.equal(
    (await tool(full, "get_skill", { id: skill.id })).items?.[0].value,
    markdown(record),
  );
  await own(brain, {
    action: "review",
    proposalId: revisionTwo.proposalId,
    accept: true,
  });
  assert.equal(
    (await tool(full, "get_skill", { id: skill.id })).items?.[0].revision,
    2,
  );
  await assert.rejects(
    own(brain, {
      action: "review",
      proposalId: competing.proposalId,
      accept: true,
    }),
    reason(409),
  );
  assert.equal(
    (await tool(full, "get_skill", { id: skill.id })).items?.[0].value,
    revision.value,
  );
  await assert.rejects(
    tool(third, "propose_skill", {
      title: "Forbidden",
      value: markdown(record),
      source: "Fixture",
    }),
    reason(403),
  );
  await transaction((db) =>
    db.query("UPDATE assistant_consents SET revoked_at=now() WHERE id=$1", [
      first.id,
    ]),
  );
  await assert.rejects(tool(first, "recall_memory"), reason(401));
  await transaction((db) =>
    db.query(
      "UPDATE assistant_consents SET expires_at=now()-interval '1 second' WHERE id=$1",
      [full.id],
    ),
  );
  await assert.rejects(tool(full, "get_skill", { id: skill.id }), reason(401));
  assert.equal(
    (await tool(second, "recall_memory", { id: shared.id })).items?.length,
    1,
  );
  trace(
    "Portable, owner-approved Skills with current record permissions, grant expiry and independent revocation",
  );
}

function scanFixture(label: string) {
  const host = label + ".example.org",
    site = "https://" + host,
    partnerHost = "events." + host,
    unselectedHost = "jobs." + host;
  return {
    home: site + "/",
    menu: site + "/menu",
    deep: site + "/menu/catering",
    map: site + "/sitemap.xml",
    orphan: site + "/listed-only",
    vintage: site + "/menu?year=2025",
    current: site + "/menu?year=2026",
    blocked: site + "/staff",
    partner: "https://" + partnerHost + "/events",
    ignored: "https://" + unselectedHost + "/careers",
  };
}
type FixtureUrls = ReturnType<typeof scanFixture>;
function fixturePage(
  u: FixtureUrls,
  raw: string,
  home: boolean,
  kind: "page" | "sitemap" = "page",
): WebsitePage {
  if (raw === u.blocked)
    throw new HttpError(
      422,
      "website_unavailable",
      "Blocked by the fixture robots policy.",
    );
  if (raw === u.map || kind === "sitemap")
    return {
      url: raw,
      title: "Site map",
      excerpt: "Public fixture sitemap",
      candidates: [],
      links: [{ url: u.orphan, label: "Archive entry" }],
    };
  const urls =
    raw === u.home
      ? [
          u.menu,
          u.menu + "?utm_source=duplicate",
          u.vintage,
          u.current,
          u.blocked,
          u.partner,
          u.ignored,
        ]
      : raw === u.menu
        ? [u.deep, u.home]
        : [];
  const label =
    raw === u.home ? "Daybreak Coffee" : "Page " + new URL(raw).pathname;
  const html =
    "<title>" +
    label +
    "</title><main><h1>" +
    label +
    "</h1><p>Daybreak Coffee runs the Market Kitchen coffee bar and offers Team catering for groups.</p>" +
    (raw === u.deep
      ? '<script type="application/ld+json">{"@type":"Service","name":"Team catering"}</script>'
      : "") +
    urls.map((url) => '<a href="' + url + '">Public page</a>').join("") +
    "</main>";
  const page = extractPage(html, new URL(raw), home);
  if (raw === u.home)
    page.links.push({ url: u.map, label: "Site map", kind: "sitemap" });
  return page;
}
const expectedPrimary = (fixtureUrls: FixtureUrls) =>
  [
    fixtureUrls.home,
    fixtureUrls.menu,
    fixtureUrls.deep,
    fixtureUrls.map,
    fixtureUrls.orphan,
    fixtureUrls.current,
    fixtureUrls.vintage,
    fixtureUrls.blocked,
  ].sort();

async function startReader(brain: string, g: Access, fixtureUrls: FixtureUrls) {
  const job = await tool(g, "start_scan", { url: fixtureUrls.home });
  assert.equal(job.brain, brain);
  assert.equal(job.mode, "assistant");
  const initial = await tool(g, "next_page");
  assert.equal(initial.job, job.job);
  return job.job as string;
}
async function deliver(
  grant: Access,
  step: ToolResult,
  fixtureUrls: FixtureUrls,
) {
  const { page, job } = step;
  if (page.url === fixtureUrls.blocked) {
    return tool(grant, "submit_page", {
      job,
      pageId: page.id,
      blocked: true,
      reason: "Blocked by the fixture robots policy.",
    });
  }
  const f = fixturePage(
    fixtureUrls,
    page.url,
    page.url === fixtureUrls.home,
    page.kind,
  );
  return tool(grant, "submit_page", {
    job,
    pageId: page.id,
    title: f.title,
    excerpt: f.excerpt,
    links: f.links.map((l) => l.url),
    facts: f.candidates.map((x) => ({
      ...x,
      key: x.key.replace(/[^\w:-]/g, "-"),
    })),
  });
}
async function scanRows(brain: string) {
  return (
    await pool().query(
      "SELECT url,status,extracted,evidence_id,observed_by FROM website_pages WHERE brain=$1 ORDER BY url",
      [brain],
    )
  ).rows;
}
async function checkAssistantHandoff() {
  const fixtureUrls = scanFixture("daybreak");
  const brain = await createBrain("Assisted scan fixture");
  const first = await consent(brain, "scan-first", [brain]);
  const second = await consent(brain, "scan-resumer", [brain]);
  const job = await startReader(brain, first, fixtureUrls);
  const manual = await pool().query(
    "SELECT start_url,site_key FROM website_brains WHERE brain=$1",
    [brain],
  );
  assert.equal(manual.rows[0].start_url, fixtureUrls.home);
  assert.equal(manual.rows[0].site_key, null);
  const publicBrain = await transaction((db) =>
    startCompany(db, selfOrigin, cloudActor, { website: fixtureUrls.home }),
  );
  assert.notEqual(publicBrain, brain);
  assert.equal(
    (
      await pool().query(
        "SELECT role FROM website_members WHERE brain=$1 AND actor=$2",
        [publicBrain, cloudActor],
      )
    ).rows[0].role,
    "contributor",
  );
  let nativeInvoked = 0;
  await scanNext(brain, selfActor, async (raw, h, k) => {
    nativeInvoked++;
    return fixturePage(fixtureUrls, raw, h, k);
  });
  assert.equal(
    nativeInvoked,
    0,
    "Assistant mode must leave website reads to the connected host.",
  );
  const task = await tool(first, "next_page");
  assert.equal(task.page.url, fixtureUrls.home);
  await deliver(first, task, fixtureUrls);
  const homeSource = (await scanRows(brain)).find(
    (p) => p.url === fixtureUrls.home,
  )?.evidence_id;
  assert.ok(homeSource);
  const replay = await deliver(second, task, fixtureUrls);
  assert.equal(replay.alreadyRead, true);
  await transaction((db) =>
    db.query("UPDATE assistant_consents SET revoked_at=now() WHERE id=$1", [
      first.id,
    ]),
  );
  await assert.rejects(tool(first, "next_page"), reason(401));
  assert.equal(
    (await tool(second, "start_scan", { url: fixtureUrls.home })).job,
    job,
  );
  await assert.rejects(
    own(brain, {
      action: "domain",
      host: new URL(fixtureUrls.partner).hostname,
    }),
    reason(409),
  );
  const seen = new Set([fixtureUrls.home]);
  for (let i = 0; i < 20; i++) {
    const next = await tool(second, "next_page");
    if (!next.page) break;
    assert.ok(
      !seen.has(next.page.url),
      "An already-read page was scheduled again.",
    );
    seen.add(next.page.url);
    await deliver(second, next, fixtureUrls);
  }
  assert.deepEqual([...seen].sort(), expectedPrimary(fixtureUrls));
  const pages = await scanRows(brain);
  assert.equal(
    pages.find((p) => p.url === fixtureUrls.home)?.evidence_id,
    homeSource,
  );
  assert.equal(
    pages.find((p) => p.url === fixtureUrls.blocked)?.status,
    "failed",
  );
  assert.equal(
    pages.find((p) => p.url === fixtureUrls.home)?.observed_by,
    first.clientId,
  );
  assert.equal(
    pages.find((p) => p.url === fixtureUrls.menu)?.observed_by,
    second.clientId,
  );
  await own(brain, {
    action: "domain",
    host: new URL(fixtureUrls.partner).hostname,
  });
  const child = await tool(second, "next_page");
  assert.equal(child.page.url, fixtureUrls.partner);
  await deliver(second, child, fixtureUrls);
  assert.equal((await tool(second, "next_page")).page, null);
  assert(!(await scanRows(brain)).some((p) => p.url === fixtureUrls.ignored));
  trace(
    "Two separately consented assistants resume one job across eight primary URLs; duplicate, blocked, sitemap-only and selected subdomain cases",
  );
}

async function checkNativeMode(mode: "upbi" | "shared") {
  const fixtureUrls = scanFixture(mode + "-mode");
  const brain = await createBrain(mode + " scan fixture");
  const client = await consent(brain, mode + "-interpreter", [brain]);
  await startReader(brain, client, fixtureUrls);
  await own(brain, { action: "mode", mode });
  const visited: string[] = [];
  async function read(
    raw: string,
    home: boolean,
    kind: "page" | "sitemap" = "page",
  ) {
    visited.push(raw);
    return fixturePage(fixtureUrls, raw, home, kind);
  }
  for (let step = 0; step < 16; step++) {
    const before = visited.length;
    await scanNext(brain, selfActor, read);
    if (visited.length === before) break;
  }
  assert.deepEqual(visited.slice().sort(), expectedPrimary(fixtureUrls));
  const before = await scanRows(brain);
  assert.equal(
    before.find((p) => p.url === fixtureUrls.blocked)?.status,
    "failed",
  );
  assert(
    !before.some(
      (p) => p.url === fixtureUrls.partner || p.url === fixtureUrls.ignored,
    ),
  );
  let proof: string;
  if (mode === "shared") {
    const page = await tool(client, "next_page");
    assert.equal(page.page.url, fixtureUrls.home);
    const stored = before.find((p) => p.url === page.page.url);
    assert(stored?.evidence_id);
    assert.equal(stored?.extracted, false);
    assert(page.page.excerpt.includes("coffee bar"));
    await assert.rejects(
      tool(client, "submit_page", {
        job: page.job,
        pageId: page.page.id,
        title: page.page.title,
        excerpt: page.page.excerpt,
        links: [],
        facts: [
          {
            key: "unverified",
            kind: "Fact",
            label: "Unverified",
            value: "Unverified",
            excerpt: "This quote is absent from the saved page.",
          },
        ],
      }),
      reason(400),
    );
    await deliver(client, page, fixtureUrls);
    assert.equal(
      (await scanRows(brain)).find((p) => p.url === page.page.url)?.evidence_id,
      stored.evidence_id,
      "Shared extraction must keep the fetched evidence identity.",
    );
    for (let i = 0; i < 15; i++) {
      const next = await tool(client, "next_page");
      if (!next.page) break;
      assert(next.page.excerpt);
      await deliver(client, next, fixtureUrls);
    }
    assert(
      (await scanRows(brain)).every(
        (p) => p.status === "failed" || p.extracted,
      ),
    );
    proof =
      "Shared scanning reuses the fetched evidence for assistant extraction without another website fetch";
  } else {
    assert(before.every((p) => p.status === "failed" || p.extracted));
    const observations = await pool().query(
      "SELECT wf.status FROM website_findings wf JOIN website_records w ON w.brain=wf.brain AND w.id=wf.record_id WHERE w.brain=$1 AND wf.value='Team catering'",
      [brain],
    );
    assert.equal(observations.rowCount, 1);
    assert.equal(observations.rows[0].status, "pending");
    await assert.rejects(tool(client, "next_page"), reason(409));
    proof =
      "UPBI performs the full unattended fixture scan and submits structured source facts for review";
  }
  await own(brain, {
    action: "domain",
    host: new URL(fixtureUrls.partner).hostname,
  });
  await scanNext(brain, selfActor, read);
  assert.equal(visited.at(-1), fixtureUrls.partner);
  assert(!visited.includes(fixtureUrls.ignored));
  trace(proof);
}

async function checkModeSwitch(mode: "assistant" | "upbi") {
  const fixtureUrls = scanFixture("switch-to-" + mode);
  const brain = await createBrain("Shared mode transition fixture");
  const client = await consent(brain, "mode-switch-reader", [brain]);
  const job = await startReader(brain, client, fixtureUrls);
  await own(brain, { action: "mode", mode: "shared" });
  const quote = "Pickup begins at eight.";
  const page: WebsitePage = {
    url: fixtureUrls.home,
    title: "Pickup hours",
    excerpt: quote,
    links: [],
    candidates: [
      {
        key: "pickup-window",
        kind: "Fact",
        label: "Pickup window",
        value: quote,
        excerpt: quote,
      },
    ],
  };
  let reads = 0;
  const read = async () => {
    reads++;
    return page;
  };
  await scanNext(brain, selfActor, read);
  const original = (await scanRows(brain))[0];
  assert.equal(original.extracted, false);
  await own(brain, { action: "mode", mode });
  if (mode === "assistant") {
    const next = await tool(client, "next_page");
    assert.equal(next.job, job);
    assert.equal(
      next.page?.url,
      fixtureUrls.home,
      "Assistant must resume the saved, unextracted Shared page.",
    );
    assert.equal(next.page?.excerpt, quote);
    await tool(client, "submit_page", {
      job,
      pageId: next.page.id,
      title: page.title,
      excerpt: quote,
      links: [],
      facts: page.candidates,
    });
  } else await scanNext(brain, selfActor, read);
  const updated = (await scanRows(brain))[0];
  assert.equal(reads, 1, "A switch must reuse the stored page.");
  assert.equal(updated.evidence_id, original.evidence_id);
  assert.equal(
    updated.extracted,
    true,
    "UPBI must finish an unextracted page after a Shared scan.",
  );
  assert.equal(
    (
      await pool().query(
        "SELECT 1 FROM website_findings WHERE brain=$1 AND value=$2",
        [brain, quote],
      )
    ).rowCount,
    1,
  );
  trace(
    "Shared → " +
      mode +
      " resumes the same saved page and evidence without a repeat website read",
  );
}

type PeerReady = { base: string; brain: string; code: string };
async function cloudPeer() {
  await migrate();
  const server = createServer(async (req, res) => {
    try {
      const path = req.url ?? "";
      if (
        req.method !== "POST" ||
        !["/api/sync/pair", "/api/sync/exchange", "/api/sync/revoke"].includes(
          path,
        )
      ) {
        res.writeHead(404).end();
        return;
      }
      const body: Buffer[] = [];
      for await (const chunk of req) body.push(Buffer.from(chunk));
      const request = new Request(process.env.UPBI_BASE_URL + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(req.headers.authorization
            ? { authorization: req.headers.authorization }
            : {}),
        },
        body: Buffer.concat(body).toString("utf8"),
      });
      const response = await syncRoute(request, {
        params: Promise.resolve({ op: path.slice(path.lastIndexOf("/") + 1) }),
      });
      res
        .writeHead(response.status, { "content-type": "application/json" })
        .end(await response.text());
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port;
  process.env.UPBI_BASE_URL = base;
  const brain = await transaction((db) =>
    startCompany(db, base, cloudActor, { name: "Common owner workspace" }),
  );
  const { code } = await transaction((db) =>
    pairingCode(db, brain, cloudActor),
  );
  process.send!({ base, brain, code } satisfies PeerReady);
  process.on("disconnect", () => {
    server.closeAllConnections();
    server.close(() => {
      void pool().end();
    });
  });
}
function peerReady(child: ChildProcess): Promise<PeerReady> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => stop(new Error("The temporary HTTP replica did not start.")),
      30000,
    );
    const stop = (err: Error) => {
      clean();
      reject(err);
    };
    const exit = () =>
      stop(new Error("The temporary HTTP replica exited during setup."));
    const message = (ready: PeerReady) => {
      clean();
      resolve(ready);
    };
    function clean() {
      clearTimeout(timer);
      child.off("exit", exit);
      child.off("error", stop);
      child.off("message", message);
    }
    child.once("message", message);
    child.once("error", stop);
    child.once("exit", exit);
  });
}
async function checkSync(remote: Pool, peer: PeerReady) {
  const brain = await createBrain("Common owner workspace");
  assert.notEqual(brain, peer.brain);
  const remoteRead = <T>(fn: (db: Db) => Promise<T>) => withReplica(remote, fn);
  const cloudManage = (body: Record<string, unknown>) =>
    remoteRead((db) => change(db, peer.brain, cloudActor, body));

  const local = await transaction(async (db) => {
    const siteRecord = await approvedLocation(db, brain);
    const note = await evidence(
      db,
      brain,
      "Owner-only note",
      "Private notes must not leave this database.",
    );
    await db.query("INSERT INTO record_notes VALUES($1,$2,$3)", [
      brain,
      siteRecord.record,
      note,
    ]);
    const unpublished = await evidence(
      db,
      brain,
      "Pending partner submission",
      "Unverified personal pickup instructions.",
    );
    const pending = await ensureRecord(
      db,
      brain,
      "unreviewed-fact",
      "Fact",
      "Unreviewed",
      "Draft value",
      unpublished,
    );
    await db.query(
      "INSERT INTO website_findings(brain,id,record_id,source_id,actor,value,status) VALUES($1,$2,$3,$4,$5,$6,'pending')",
      [
        brain,
        randomUUID(),
        pending,
        unpublished,
        "fixture-partner",
        "Draft value",
      ],
    );
    return { ...siteRecord, note, pendingSource: unpublished };
  });
  const agent = await consent(brain, "self-only-client", [brain, local.record]);
  const collection = (await own(brain, {
    action: "collection",
    writer: agent.clientId,
    title: "Dispatch team",
    audience: [agent.clientId],
  })) as { id: string };
  const team = await tool(agent, "save_memory", {
    ...memoryInput,
    title: "Selected team memory",
    visibility: "team",
    collectionId: collection.id,
  });
  const unselected = await tool(agent, "save_memory", {
    ...memoryInput,
    title: "Unselected team memory",
    visibility: "team",
    collectionId: collection.id,
  });
  const privateItem = await tool(agent, "save_memory", {
    ...memoryInput,
    title: "Private memory",
  });
  const company = await tool(agent, "save_memory", {
    ...memoryInput,
    title: "Approved company memory",
    visibility: "company",
  });
  await own(brain, {
    action: "review",
    proposalId: company.proposalId,
    accept: true,
  });
  const skill = (await own(brain, {
    action: "save",
    entry: {
      kind: "skill",
      title: "Confirm order",
      source: "Approved handbook",
      value: markdown(local.record),
    },
  })) as { id: string };
  const fieldEntry = {
    kind: "field",
    title: "Mission",
    fieldId: "fld_0016",
    subjectId: brain,
    source: "Owner handbook",
    value: "Serve the neighborhood.",
  };
  const field = (await own(brain, { action: "save", entry: fieldEntry })) as {
    id: string;
  };
  const noToken = await fetch(peer.base + "/api/sync/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(noToken.status, 401);
  await assert.rejects(
    connectCloud(brain, "unknown-owner", peer.code),
    reason(404),
  );
  await connectCloud(brain, selfActor, peer.code);
  const replay = await fetch(peer.base + "/api/sync/pair", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code: peer.code,
      brain: "another-brain",
      origin: selfOrigin,
      secret: secret(),
    }),
  });
  assert.equal(replay.status, 404);

  assert.equal((await synchronize(brain, selfActor)).conflicts, 0);
  const remoteRecord = (
    await remote.query(
      "SELECT id FROM website_records WHERE brain=$1 AND natural_key='market-kitchen'",
      [peer.brain],
    )
  ).rows[0]?.id;
  assert(remoteRecord);
  assert.notEqual(remoteRecord, local.record);
  const fieldAtCloud = async () =>
    (
      await remoteRead((db) =>
        readItems(
          db,
          { brain: peer.brain, actor: cloudActor },
          "field",
          field.id,
        ),
      )
    )[0];
  const fieldAtSelf = async () =>
    (
      await transaction((db) =>
        readItems(db, { brain, actor: selfActor }, "field", field.id),
      )
    )[0];
  assert.equal((await fieldAtCloud()).value, fieldEntry.value);
  assert.equal((await fieldAtCloud()).subjectId, peer.brain);
  const cloudSkill = (
    await remoteRead((db) =>
      readItems(
        db,
        { brain: peer.brain, actor: cloudActor },
        "skill",
        skill.id,
      ),
    )
  )[0];
  assert.deepEqual(cloudSkill.recordRefs, [remoteRecord]);
  assert.deepEqual(
    skillMetadata(cloudSkill.value).refs,
    [remoteRecord],
    "Portable Skill links must address the corresponding approved record on the receiving installation.",
  );
  assert.equal(
    (
      await remote.query(
        "SELECT 1 FROM website_records WHERE brain=$1 AND natural_key='unreviewed-fact'",
        [peer.brain],
      )
    ).rowCount,
    0,
  );
  assert.equal(
    (
      await remote.query("SELECT 1 FROM assistant_consents WHERE brain=$1", [
        peer.brain,
      ])
    ).rowCount,
    0,
  );
  assert.equal(
    (await remote.query("SELECT 1 FROM grants WHERE brain=$1", [peer.brain]))
      .rowCount,
    0,
  );
  const memoryIds = async () =>
    (
      await remote.query(
        "SELECT id FROM sync_memory_inbox WHERE brain=$1 ORDER BY id",
        [peer.brain],
      )
    ).rows.map((r) => String(r.id));
  assert.deepEqual(
    await memoryIds(),
    [],
    "No memories are selected on a new pairing.",
  );
  let priorRevision = (await fieldAtCloud()).revision;
  assert.equal((await synchronize(brain, selfActor)).conflicts, 0);
  assert.equal((await fieldAtCloud()).revision, priorRevision);
  trace(
    "HTTP sync between two fresh PostgreSQL databases, one-time owner pairing, scoped projections, local record ID translation, and idempotent retries",
  );

  const selfEdit = async (value: string) =>
    own(brain, {
      action: "save",
      entry: {
        ...fieldEntry,
        value,
        itemId: field.id,
        baseRevision: (await fieldAtSelf()).revision,
      },
    });
  const remoteEdit = async (value: string) =>
    cloudManage({
      action: "save",
      entry: {
        ...fieldEntry,
        value,
        itemId: field.id,
        subjectId: peer.brain,
        baseRevision: (await fieldAtCloud()).revision,
      },
    });
  await remoteEdit("First change on Cloud.");
  assert.equal((await synchronize(brain, selfActor)).conflicts, 0);
  assert.equal((await fieldAtSelf()).value, "First change on Cloud.");
  await selfEdit("Independent self-hosted edit.");
  await remoteEdit("Independent Cloud edit.");
  assert.equal((await synchronize(brain, selfActor)).conflicts, 1);
  assert.equal((await fieldAtSelf()).value, "Independent self-hosted edit.");
  assert.equal((await fieldAtCloud()).value, "Independent Cloud edit.");
  const key = "field:" + field.id;
  const conflicts = await pool().query(
    "SELECT name FROM sync_conflicts WHERE brain=$1",
    [brain],
  );
  assert.deepEqual(conflicts.rows, [{ name: key }]);
  await own(brain, { action: "resolve-sync", name: key, choice: "remote" });
  assert.equal((await synchronize(brain, selfActor)).conflicts, 0);
  assert.equal((await fieldAtSelf()).value, "Independent Cloud edit.");
  trace(
    "Changes sync in both directions; concurrent edits survive until an owner resolves their conflict",
  );

  await assert.rejects(
    own(brain, { action: "sync-choices", sources: [local.note], memories: [] }),
    (e) => e instanceof HttpError,
  );
  await assert.rejects(
    own(brain, {
      action: "sync-choices",
      sources: [local.pendingSource],
      memories: [],
    }),
    (e) => e instanceof HttpError,
  );
  await assert.rejects(
    own(brain, {
      action: "sync-choices",
      sources: [],
      memories: [privateItem.id],
    }),
    (e) => e instanceof HttpError,
  );
  await own(brain, {
    action: "sync-choices",
    sources: [local.source],
    memories: [team.id],
  });
  assert.equal((await synchronize(brain, selfActor)).conflicts, 0);
  assert.deepEqual(await memoryIds(), ["team-memory:" + team.id]);
  const unexpected = [
    local.note,
    local.pendingSource,
    privateItem.id,
    unselected.id,
    company.id,
  ];
  const sources = (
    await remote.query(
      "SELECT external_id FROM sync_evidence WHERE brain=$1 ORDER BY external_id",
      [peer.brain],
    )
  ).rows.map((r) => String(r.external_id));
  assert.deepEqual(sources, ["evidence:" + local.source]);
  const notes = await remote.query(
    "SELECT 1 FROM sources WHERE brain=$1 AND excerpt LIKE '%Private notes must not leave%'",
    [peer.brain],
  );
  assert.equal(notes.rowCount, 0);
  assert(
    ![...sources, ...(await memoryIds())].some((s) =>
      unexpected.some((id) => id && s.endsWith(id)),
    ),
  );
  assert.equal(
    (
      await remote.query("SELECT 1 FROM team_collections WHERE brain=$1", [
        peer.brain,
      ])
    ).rowCount,
    0,
  );
  await own(brain, { action: "sync-choices", sources: [], memories: [] });
  assert.equal((await synchronize(brain, selfActor)).conflicts, 0);
  assert.deepEqual(await memoryIds(), []);
  await own(brain, { action: "unlink" });
  await assert.rejects(synchronize(brain, selfActor), reason(404));
  process.env.UPBI_CLOUD_URL = "http://127.0.0.1:1";
  try {
    assert.equal(await deliverRevocations(brain), 0);
  } finally {
    process.env.UPBI_CLOUD_URL = peer.base;
  }
  assert.equal(
    (
      await pool().query("SELECT 1 FROM sync_revocations WHERE brain=$1", [
        brain,
      ])
    ).rowCount,
    1,
  );
  assert.equal(await deliverRevocations(brain), 1);
  assert.equal(
    (
      await remote.query(
        "SELECT 1 FROM sync_links WHERE brain=$1 AND revoked_at IS NOT NULL AND secret_hash IS NULL",
        [peer.brain],
      )
    ).rowCount,
    1,
  );
  assert.equal(await deliverRevocations(brain), 0);
  const renewal = await remoteRead((db) =>
    pairingCode(db, peer.brain, cloudActor),
  );
  await connectCloud(brain, selfActor, renewal.code);
  await cloudManage({ action: "unlink" });
  await assert.rejects(synchronize(brain, selfActor), reason(403));
  trace(
    "Disconnect on either installation revokes the link; offline disconnect is durable and acknowledged on retry",
  );
  trace(
    "Owners select approved evidence and team memories; personal notes, pending evidence, unselected memories and app grants stay local; unlink stops exchange",
  );
}

async function main() {
  const base = new URL(process.env.DATABASE_URL!);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname))
    throw new Error(
      "Workspace acceptance requires a local PostgreSQL cluster.",
    );
  const admin = new Pool({ connectionString: base.href });
  const suffix = randomUUID().replaceAll("-", "");
  const names = [
    "upbi_workspace_self_" + suffix,
    "upbi_workspace_cloud_" + suffix,
  ];
  const created: string[] = [];
  let cloud: ChildProcess | undefined, remote: Pool | undefined;
  try {
    for (const name of names) {
      await admin.query("CREATE DATABASE " + name);
      created.push(name);
    }
    const self = new URL(base),
      peerDb = new URL(base);
    self.pathname = "/" + names[0];
    peerDb.pathname = "/" + names[1];
    process.env.DATABASE_URL = self.href;
    process.env.UPBI_BASE_URL = selfOrigin;
    process.env.UPBI_MCP_WRITES = "1";
    process.env.BETTER_AUTH_SECRET = secret();
    delete process.env.UPBI_SYNC_SECRET;
    delete process.env.UPBI_MODEL;
    delete process.env.UPBI_MODEL_URL;
    delete process.env.UPBI_MODEL_KEY;
    await migrate();
    cloud = spawn(
      process.execPath,
      ["--import", "tsx", "tests/assistant-workspaces.ts", "--cloud-test-peer"],
      {
        env: {
          ...process.env,
          DATABASE_URL: peerDb.href,
          BETTER_AUTH_SECRET: secret(),
        },
        stdio: ["ignore", "inherit", "inherit", "ipc"],
        windowsHide: true,
      },
    );
    const peer = await peerReady(cloud);
    process.env.UPBI_CLOUD_URL = peer.base;
    remote = new Pool({ connectionString: peerDb.href });
    const peerPool = remote;
    const checks: [string, () => Promise<void>][] = [
      ["Scoped memories and Skills", checkMemoriesAndSkills],
      ["Assistant handoff", checkAssistantHandoff],
      ["UPBI mode", () => checkNativeMode("upbi")],
      ["Shared mode", () => checkNativeMode("shared")],
      ["Shared to Assistant", () => checkModeSwitch("assistant")],
      ["Shared to UPBI", () => checkModeSwitch("upbi")],
      ["Two-replica HTTP sync", () => checkSync(peerPool, peer)],
    ];
    const failures: string[] = [];
    for (const [name, run] of checks) {
      try {
        await run();
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unexpected failure";
        failures.push(name + " — " + message);
        console.error("FAIL " + name + " — " + message);
        if (error instanceof Error && error.stack)
          console.error(
            error.stack
              .split("\n")
              .filter((l) => l.includes("assistant-workspaces.ts"))
              .slice(0, 2)
              .join("\n"),
          );
      }
    }
    assert.equal(failures.length, 0, failures.join("\n"));
  } finally {
    if (cloud && cloud.exitCode === null && !cloud.killed) {
      const stopped = once(cloud, "exit");
      if (cloud.connected) cloud.disconnect();
      const endTimer = setTimeout(() => cloud?.kill(), 5000);
      try {
        await stopped;
      } finally {
        clearTimeout(endTimer);
      }
    }
    if (remote) await remote.end();
    await pool().end();
    for (const name of created)
      if (/^upbi_workspace_(self|cloud)_[0-9a-f]{32}$/.test(name))
        await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
    await admin.end();
  }
}
(process.argv.includes("--cloud-test-peer") ? cloudPeer() : main()).catch(
  (error) => {
    console.error(
      error instanceof Error ? error.message : "Workspace acceptance failed.",
    );
    process.exitCode = 1;
    if (process.send && process.connected) process.disconnect();
  },
);
