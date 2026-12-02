import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { migrate } from "../scripts/migrate";
import { invoke } from "../server/assistant";
import { actorForUser } from "../server/auth";
import {
  activePeriod,
  finishExtraction,
  releaseAbandonedUsage,
  reserveExtraction,
} from "../server/billing/credits";
import { HttpError, hash } from "../server/common";
import { pool, transaction } from "../server/db";
import type { Access } from "../server/items";
import { runJobs } from "../server/jobs";
import { change } from "../server/management";
import { extractPage } from "../server/website/extract";
import { challenge, verifyOwner } from "../server/website/review";
import {
  rescan,
  scanNext,
  snapshot,
  startCompany,
} from "../server/website/store";

const origin = "http://127.0.0.1:4367",
  user = randomUUID(),
  owner = actorForUser(user);
const quoted = "Market Kitchen serves groups of ten.";
const observed = {
  key: "group-minimum",
  kind: "Fact",
  label: "Group minimum",
  value: "10 guests",
  quote: quoted,
};
const modelEndpoint =
  "https://generativelanguage.googleapis.com/v1beta/models/fixture-model:generateContent";
const selfEndpoint = "https://selfhost.example.invalid/model";
const status = (expected: number) => (e: unknown) =>
  e instanceof HttpError && e.status === expected;

function website(children = 0, childOffering = "Coffee delivery") {
  return async (raw: string, home: boolean) => {
    const links = home
      ? Array.from(
          { length: children },
          (_, i) => '<a href="/page-' + (i + 1) + '">Page ' + (i + 1) + "</a>",
        ).join(" ")
      : "";
    const records = home
      ? [
          {
            "@type": "CafeOrCoffeeShop",
            name: "Daybreak Coffee",
            address: "18 Market Street",
          },
          { "@type": "Service", name: "Team Coffee Break" },
        ]
      : [
          {
            "@type": "Service",
            name: childOffering + " " + new URL(raw).pathname,
          },
        ];
    const graph =
      '<script type="application/ld+json">' +
      JSON.stringify({ "@graph": records }) +
      "</script>";
    return extractPage(
      "<title>Daybreak Coffee</title>" +
        graph +
        "<p>" +
        quoted +
        "</p>" +
        links,
      new URL(raw),
      home,
    );
  };
}
const state = (brain: string, actor = owner) =>
  transaction((db) => snapshot(db, brain, actor), true);
const own = (brain: string, body: Record<string, unknown>) =>
  transaction((db) => change(db, brain, owner, body));
const restart = (brain: string, actor = owner) =>
  transaction((db) => rescan(db, brain, actor));
const create = (data: { name?: string; website?: string }, actor = owner) =>
  transaction((db) => startCompany(db, origin, actor, data));
const usage = async (brain: string) =>
  (
    await pool().query(
      "SELECT * FROM cloud_credit_usage WHERE brain=$1 ORDER BY recorded_at",
      [brain],
    )
  ).rows;
const period = (brain: string) =>
  transaction((db) => activePeriod(db, brain), true);

async function assistantGrant(brain: string): Promise<Access> {
  // Real consent and scopes are enforced by the MCP tool dispatcher. Its OAuth transport has a separate suite.
  const id = randomUUID(),
    clientId = "local-" + randomUUID(),
    scopes = ["brain:read", "scan:write"];
  await transaction(async (db) => {
    await db.query(
      'INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,$1,$2,true) ON CONFLICT DO NOTHING',
      [user, user + "@example.invalid"],
    );
    await db.query(
      'INSERT INTO "oauthClient"(id,"clientId",name,"redirectUris") VALUES($1,$1,$1,$2)',
      [clientId, JSON.stringify(["https://client.example.invalid/callback"])],
    );
    await db.query(
      "INSERT INTO assistant_consents(id,brain,user_id,actor,client_id,scopes,record_ids,expires_at,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '1 hour',$8)",
      [id, brain, user, owner, clientId, scopes, [], hash(id)],
    );
  });
  return { id, brain, actor: owner, clientId, scopes, recordIds: [] };
}

async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname),
    "Use a local PostgreSQL database.",
  );
  const admin = new Pool({ connectionString: url.href }),
    name = "upbi_credits_" + randomUUID().replaceAll("-", "");
  const realFetch = globalThis.fetch;
  await admin.query("CREATE DATABASE " + name);
  try {
    url.pathname = "/" + name;
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      UPBI_BASE_URL: origin,
      UPBI_CLOUD_BILLING: "1",
      UPBI_MCP_WRITES: "1",
      GEMINI_API_KEY: "fixture-model-key",
    });
    await migrate();
    const plans = (
      await pool().query(
        "SELECT id,monthly_cents,included_credits,stripe_price_id FROM cloud_billing_plans ORDER BY id",
      )
    ).rows;
    assert.deepEqual(plans, [
      {
        id: "growth",
        monthly_cents: 10000,
        included_credits: 1500,
        stripe_price_id: null,
      },
      {
        id: "scale",
        monthly_cents: null,
        included_credits: null,
        stripe_price_id: null,
      },
      {
        id: "starter",
        monthly_cents: 2000,
        included_credits: 300,
        stripe_price_id: null,
      },
    ]);
    const rates = (
      await pool().query(
        "SELECT provider,credits,active FROM cloud_model_settings ORDER BY provider",
      )
    ).rows;
    assert.deepEqual(rates, [
      { provider: "anthropic", credits: 2, active: false },
      { provider: "gemini", credits: 1, active: false },
      { provider: "openai", credits: 1, active: false },
    ]);
    await pool().query(
      "UPDATE cloud_model_settings SET active=true,model='fixture-model',credits=3 WHERE provider='gemini'",
    );
    let modelCalls = 0,
      selfCalls = 0,
      failModel = false;
    let arrive: (() => void) | undefined,
      waitForRelease: Promise<void> | undefined;
    const unexpected: string[] = [];
    globalThis.fetch = async (input, init) => {
      const u = input instanceof Request ? input.url : String(input);
      if (u === selfEndpoint) {
        selfCalls++;
        return Response.json({
          choices: [{ message: { content: JSON.stringify([observed]) } }],
        });
      }
      if (u !== modelEndpoint) {
        unexpected.push(new URL(u).origin);
        throw Error("Unexpected outbound request in credit acceptance");
      }
      assert.equal(
        new Headers(init?.headers).get("x-goog-api-key"),
        "fixture-model-key",
      );
      modelCalls++;
      arrive?.();
      if (waitForRelease) await waitForRelease;
      if (failModel)
        return Response.json({ error: "fixture failure" }, { status: 503 });
      return Response.json({
        responseId: "fixture-request-" + modelCalls,
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [{ text: JSON.stringify({ observations: [observed] }) }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 13,
          candidatesTokenCount: 4,
          totalTokenCount: 17,
        },
      });
    };

    const address = "https://daybreak.example.org/",
      brain = await create({ website: address });
    const trial = (await state(brain)).run;
    assert.equal((await state(brain)).scanMode, "upbi");
    assert.equal((await state(brain)).role, "contributor");
    await scanNext(brain, owner, async () => {
      throw new HttpError(
        503,
        "fixture_down",
        "Website temporarily unavailable.",
      );
    });
    assert.equal((await state(brain)).pages[0].status, "failed");
    await restart(brain);
    assert.equal(
      (await state(brain)).run,
      trial,
      "Retry the original failed first page on the same trial",
    );
    assert.equal((await state(brain)).pages[0].status, "queued");
    assert.equal(modelCalls, 0);
    const proof = await transaction((db) => challenge(db, brain, owner));
    await verifyOwner(brain, owner, async (host) => {
      assert.equal(host, proof.host);
      return [[proof.value]];
    });

    // Populate the saved-page path normally, then let the production background worker process it.
    // No method in runJobs needs to fetch a real website because all pending pages have saved evidence.
    await own(brain, { action: "mode", mode: "shared" });
    const many = website(28);
    for (let i = 0; i < 30; i++) await scanNext(brain, owner, many);
    const saved = await state(brain);
    assert.equal(saved.pages.length, 20);
    assert.ok(saved.pages.every((p) => p.status === "read"));
    assert.equal(modelCalls, 0);
    await own(brain, { action: "mode", mode: "upbi" });
    for (let i = 0; i < 20; i++) {
      const job = await runJobs();
      assert.equal(job.pages, 1);
    }
    assert.equal((await runJobs()).pages, 0);
    const built = await state(brain);
    assert.equal(built.name, "Daybreak Coffee");
    assert.ok(
      built.records.some(
        (r) => r.kind === "Offering" && r.value === "Team Coffee Break",
      ),
    );
    assert.ok(
      built.records.some(
        (r) => r.kind === "Location" && r.value.includes("18 Market Street"),
      ),
    );
    const minimum = built.records.find((r) => r.label === "Group minimum");
    assert.equal(minimum?.value, "10 guests");
    assert.equal(minimum.approved, false);
    assert.ok(
      minimum.findings.some(
        (f) => f.url === address && f.excerpt.includes(quoted),
      ),
    );
    assert.equal(modelCalls, 20);
    const freeRows = await usage(brain);
    assert.equal(freeRows.length, 20);
    assert.ok(
      freeRows.every(
        (r) =>
          r.credits === 0 && r.state === "complete" && r.period_start === null,
      ),
    );
    assert.ok(
      freeRows.every(
        (r) =>
          r.provider === "gemini" &&
          r.model === "fixture-model" &&
          r.request_id &&
          r.provider_usage,
      ),
    );
    assert.equal(await period(brain), undefined);
    await assert.rejects(() => restart(brain), status(402));
    await assert.rejects(
      () =>
        own(brain, { action: "domain", host: "pickup.daybreak.example.org" }),
      status(402),
    );
    const secondActor = actorForUser(randomUUID());
    assert.equal(await create({ website: address }, secondActor), brain);
    await pool().query(
      "UPDATE website_brains SET started_at=now()-interval '1 minute' WHERE brain=$1",
      [brain],
    );
    await assert.rejects(() => restart(brain, secondActor), status(402));
    const g = await assistantGrant(brain);
    const existing = (await invoke(g, "start_scan", {
      url: address,
      requestId: randomUUID(),
    })) as { job: string };
    assert.equal(existing.job, trial);
    assert.equal(
      (await usage(brain)).length,
      20,
      "Resuming through MCP does not purchase a scan",
    );
    assert.equal(
      (await state(brain)).pages.length,
      20,
      "The existing graph stays available without a plan",
    );

    // Seed a small already-paid term; the processor's authenticated invoice path is covered by tests/stripe.ts.
    await pool().query(
      `INSERT INTO cloud_billing_periods(brain,period_start,period_end,plan,allowance,stripe_subscription,stripe_customer,invoice_id)
      VALUES($1,date_trunc('second',now())-interval '2 days'+interval '321 microseconds',date_trunc('second',now())+interval '25 days','starter',7,'fixture-sub','fixture-customer','fixture-invoice')`,
      [brain],
    );
    await assert.rejects(
      () => restart(brain, secondActor),
      status(403),
      "A contributor cannot spend the owner's credits",
    );
    await Promise.all([restart(brain), restart(brain)]);
    const run = (await state(brain)).run;
    assert.notEqual(run, trial);
    assert.equal((await period(brain)).spent, 1);
    assert.equal(
      (await usage(brain)).filter((r) => r.work_key === "scan").length,
      1,
    );
    await scanNext(brain, owner, async () => {
      throw new HttpError(
        503,
        "fixture_down",
        "Website temporarily unavailable.",
      );
    });
    assert.equal((await state(brain)).pages[0].status, "failed");
    await restart(brain);
    assert.equal(
      (await state(brain)).run,
      run,
      "An owner can retry a paid scan's failed first page within the same run",
    );
    assert.equal(
      (await period(brain)).spent,
      1,
      "Retrying the same paid scan has no new scan fee",
    );
    const workerStarted = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    let release!: () => void;
    waitForRelease = new Promise<void>((resolve) => {
      release = resolve;
    });
    const paidReader = website(4, "Paid-run delivery"),
      paidRoot = scanNext(brain, owner, paidReader);
    try {
      await Promise.race([
        workerStarted,
        paidRoot.then(() => {
          throw Error(
            "The model worker finished without reserving its paid page",
          );
        }),
      ]);
      assert.equal((await period(brain)).spent, 4);
      await scanNext(brain, owner, paidReader);
      assert.equal(
        modelCalls,
        21,
        "A concurrent worker cannot duplicate the page's model call",
      );
    } finally {
      release();
      await paidRoot;
      arrive = undefined;
      waitForRelease = undefined;
    }
    const queue = (await state(brain)).pages;
    assert.equal(queue.length, 5);
    const last = async (key: string) =>
      (await usage(brain)).find((r) => r.run_id === run && r.work_key === key);
    assert.equal((await last(queue[0].id)).credits, 3);
    assert.equal((await last(queue[0].id)).provider_usage.totalTokens, 17);
    failModel = true;
    await scanNext(brain, owner, paidReader);
    failModel = false;
    assert.equal(
      (await period(brain)).spent,
      4,
      "Provider failures refund the reserved credits",
    );
    assert.equal((await last(queue[1].id)).state, "failed");
    assert.equal((await last(queue[1].id)).credits, 0);
    await transaction((db) =>
      finishExtraction(db, brain, run, queue[1].id, { ok: false, usage: null }),
    );
    assert.equal((await period(brain)).spent, 4);

    const abandoned = queue[2].id;
    assert.ok(
      await transaction((db) => reserveExtraction(db, brain, run, abandoned)),
    );
    assert.equal(
      await transaction((db) => reserveExtraction(db, brain, run, abandoned)),
      undefined,
    );
    assert.equal((await period(brain)).spent, 7);
    await pool().query(
      "UPDATE cloud_credit_usage SET recorded_at=now()-interval '11 minutes' WHERE brain=$1 AND work_key=$2 AND run_id=$3",
      [brain, abandoned, run],
    );
    await Promise.all([
      transaction((db) => releaseAbandonedUsage(db, brain)),
      transaction((db) => releaseAbandonedUsage(db, brain)),
    ]);
    assert.equal((await period(brain)).spent, 4);
    assert.equal((await last(abandoned)).failure, "interrupted");
    const beforeRecovery = modelCalls;
    await scanNext(brain, owner, paidReader);
    assert.equal(
      modelCalls,
      beforeRecovery,
      "The interrupted work key cannot spend twice",
    );
    await scanNext(brain, owner, paidReader);
    assert.equal((await period(brain)).spent, 7);
    const beforeExhaustion = modelCalls;
    await scanNext(brain, owner, paidReader);
    assert.equal(modelCalls, beforeExhaustion);
    const declined = await last(queue[4].id);
    assert.equal(declined?.state, "failed");
    assert.equal(declined?.failure, "insufficient_credits");
    assert.equal(declined?.credits, 0);
    const fallback = (await state(brain)).records.find(
      (r) => r.value === "Paid-run delivery /page-4",
    );
    assert.ok(
      fallback?.findings.some((f) => f.url === queue[4].url),
      "An unaffordable model job still preserves deterministic page findings",
    );
    assert.equal((await period(brain)).spent, 7);
    await assert.rejects(() => restart(brain), status(402));
    const accounting = (await usage(brain)).filter((r) => r.run_id === run);
    assert.equal(
      accounting.reduce((sum, r) => sum + r.credits, 0),
      7,
    );
    await pool().query(
      "UPDATE cloud_billing_periods SET period_end=now()-interval '1 minute' WHERE brain=$1",
      [brain],
    );
    assert.equal(await period(brain), undefined);
    await assert.rejects(() => restart(brain), status(402));

    await pool().query(
      "UPDATE cloud_model_settings SET active=false WHERE active",
    );
    const manual = await create({ name: "Manual assistant brain" }),
      assistant = await assistantGrant(manual);
    const args = {
      url: "https://juniper.example.org/",
      requestId: randomUUID(),
    };
    await assert.rejects(
      () =>
        invoke({ ...assistant, scopes: ["brain:read"] }, "start_scan", args),
      status(403),
    );
    const started = (await invoke(assistant, "start_scan", args)) as {
      job: string;
    };
    assert.deepEqual(await invoke(assistant, "start_scan", args), started);
    assert.equal((await state(manual)).run, started.job);
    await scanNext(manual, owner, website());
    assert.ok(
      (await state(manual)).records.some(
        (r) => r.value === "Team Coffee Break",
      ),
    );
    assert.equal((await usage(manual)).length, 0);
    assert.equal(
      modelCalls,
      beforeExhaustion,
      "Disabled models never contact a provider",
    );
    await assert.rejects(() => restart(manual), status(402));
    await pool().query(
      `INSERT INTO cloud_billing_periods(brain,period_start,period_end,plan,allowance,stripe_subscription,stripe_customer,invoice_id)
        VALUES($1,now()-interval '1 day',now()+interval '26 days','starter',2,'fixture-domain-sub','fixture-domain-customer','fixture-domain-invoice')`,
      [manual],
    );
    const subdomain = { action: "domain", host: "pickup.juniper.example.org" };
    await own(manual, subdomain);
    const extension = await state(manual);
    assert.notEqual(extension.run, started.job);
    assert.equal(extension.pages[0].url, "https://pickup.juniper.example.org/");
    assert.equal((await period(manual)).spent, 1);
    await own(manual, subdomain);
    const resumed = (await invoke(assistant, "start_scan", {
      requestId: randomUUID(),
    })) as { job: string };
    assert.equal(resumed.job, extension.run);
    assert.equal(
      (await period(manual)).spent,
      1,
      "Repeating a domain approval or resuming through MCP keeps the original scan charge",
    );

    process.env.UPBI_CLOUD_BILLING = "0";
    Object.assign(process.env, {
      UPBI_MODEL_URL: selfEndpoint,
      UPBI_MODEL: "self-host-fixture",
      UPBI_MODEL_KEY: "fixture-local-key",
      UPBI_MODEL_CALLS_PER_SCAN: "2",
    });
    const self = await create({ name: "Self-hosted kitchen" });
    await own(self, { action: "mode", mode: "upbi" });
    await transaction((db) =>
      rescan(db, self, owner, "https://self-kitchen.example.org/"),
    );
    for (let i = 0; i < 26; i++) await scanNext(self, owner, website(24));
    const selfBrain = await state(self);
    assert.equal(selfBrain.pages.length, 25);
    assert.ok(selfBrain.pages.every((p) => p.status === "read"));
    assert.equal(selfCalls, 2);
    assert.ok(selfBrain.records.some((r) => r.label === "Group minimum"));
    await restart(self);
    assert.notEqual((await state(self)).run, selfBrain.run);
    assert.equal((await usage(self)).length, 0);
    assert.equal(
      (
        await pool().query("SELECT 1 FROM cloud_scan_runs WHERE brain=$1", [
          self,
        ])
      ).rowCount,
      0,
    );
    assert.deepEqual(unexpected, []);
    console.log(
      "Passed launch pricing, the 20-page Cloud trial, failed-site retry, worker extraction and graph evidence, owner and MCP scan permissions, paid reservations and refunds, expiry, and unmetered self-hosting. Webpages, claim DNS, model responses, and the paid period were local fixtures.",
    );
  } finally {
    globalThis.fetch = realFetch;
    await pool().end();
    try {
      await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
    } finally {
      await admin.end();
    }
  }
}
main().catch((e) => {
  console.error(
    e instanceof Error ? e.stack : "Cloud credit acceptance failed",
  );
  process.exitCode = 1;
});
