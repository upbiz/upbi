import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool, transaction } from "../server/db";
import { hash, profileId } from "../server/common";
import { scanNext } from "../server/website/store";
import { verifyOwner } from "../server/website/review";
import { extractPage } from "../server/website/extract";
import { webUrl, publicAddress } from "../server/website/fetch";
import { support } from "../clients/support";
import type { WebsiteBrain } from "../server/website/types";

const base = process.env.UPBI_BASE_URL!;
class Browser {
  jar = new Map<string, string>();
  async call(path: string, body?: unknown, status = 200) {
    const response = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: base,
        "Content-Type": "application/json",
        Cookie: [...this.jar].map(([k, v]) => k + "=" + v).join("; "),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "manual",
    });
    const data = await response.json();
    assert.equal(
      response.status,
      status,
      path + " " + JSON.stringify(data.error ?? {}),
    );
    for (const c of response.headers.getSetCookie()) {
      const [key, value] = c.split(";")[0].split("=");
      this.jar.set(key, value);
    }
    return data;
  }
}
async function run() {
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
  assert.equal(
    webUrl("www.example.org/contact?ref=home#top").href,
    "https://www.example.org/contact",
  );
  for (const url of [
    "http://localhost",
    "https://127.0.0.1",
    "https://example.org:444",
    "file:///page",
  ])
    assert.throws(() => webUrl(url));
  assert.ok(
    !publicAddress("127.0.0.1") &&
      !publicAddress("::1") &&
      !publicAddress("::ffff:10.0.0.1") &&
      publicAddress("93.184.216.34"),
  );
  const a = new Browser(),
    b = new Browser(),
    c = new Browser();
  const hostname = "cafe-" + randomUUID() + ".example.org",
    url = "https://" + hostname + "/";
  const created = (await a.call("/onboarding/companies", { website: url }, 201))
    .brain as WebsiteBrain;
  const brain = created.id,
    root = "/onboarding/brains/" + brain,
    actor = hash(a.jar.get("upbi_actor")!);
  const state = async (user = a) =>
    (await user.call(root)).brain as WebsiteBrain;
  assert.equal(created.role, "contributor");
  assert.equal(created.claimed, false);
  assert.deepEqual(
    created.pages.map((p) => p.status),
    ["queued"],
  );
  assert.equal(
    (
      await b.call(
        "/onboarding/companies",
        { website: "www." + hostname + "/" },
        201,
      )
    ).brain.id,
    brain,
  );
  await c.call(root, undefined, 401);
  await a.call(root + "/grant", { recordIds: [brain], days: 14 }, 403);
  assert.equal(created.scanMode, "assistant");
  await transaction((db) =>
    db.query(
      "UPDATE website_brains SET scan_mode=\x27upbi\x27 WHERE brain=$1",
      [brain],
    ),
  );
  let requests = 0;
  const fixture = async (raw: string, home: boolean) => {
    requests++;
    const body = home
      ? '<title>Copper Cup</title><script type="application/ld+json">' +
        JSON.stringify({
          "@graph": [
            {
              "@type": "CafeOrCoffeeShop",
              name: "Copper Cup",
              address: {
                streetAddress: "18 Canal Street",
                addressLocality: "Madison",
              },
            },
            { "@type": "Service", name: "Coffee for teams" },
          ],
        }) +
        '</script><p>Neighborhood coffee shop with group catering and local pickup.</p><a href="/contact">Contact us</a>'
      : "<title>Visit Copper Cup</title><p>Public business hours and directions to the shop.</p>";
    return extractPage(body, new URL(raw), home);
  };
  let started!: () => void, release!: () => void;
  const entered = new Promise<void>((r) => {
      started = r;
    }),
    gate = new Promise<void>((r) => {
      release = r;
    });
  const first = scanNext(brain, actor, async (u, h) => {
    started();
    await gate;
    return fixture(u, h);
  });
  await entered;
  try {
    await scanNext(brain, actor, fixture);
    assert.equal((await state()).pages[0].status, "reading");
  } finally {
    release();
  }
  await first;
  let midway = await state();
  assert.ok(midway.records.some((r) => r.value === "Coffee for teams"));
  assert.ok(midway.records.some((r) => r.kind === "Location"));
  assert.deepEqual(
    midway.pages.map((p) => p.status),
    ["read", "queued"],
  );
  await scanNext(brain, actor, fixture);
  assert.equal(requests, 2);
  let done = await state();
  assert.deepEqual(
    done.pages.map((p) => p.status),
    ["read", "read"],
  );
  assert.equal(done.name, "Copper Cup");
  assert.ok(done.records.every((r) => !r.approved));
  console.log(
    "PASS Website entry, URL deduplication, incremental records and source links (HTML fixture)",
  );
  const q = done.questionId,
    privateText = "Private second-partner worksheet";
  await b.call(root + "/review", {
    action: "suggest",
    recordId: q,
    value: "Call the booking desk.",
    source: privateText,
    excerpt: "Internal referral arrangements.",
  });
  assert.ok(!JSON.stringify(await state()).includes(privateText));
  assert.ok(JSON.stringify(await state(b)).includes(privateText));
  assert.equal(
    (await c.call("/onboarding/companies", { website: url }, 201)).brain.id,
    brain,
  );
  assert.ok(!JSON.stringify(await state(c)).includes(privateText));
  await b.call(
    root + "/review",
    { action: "approve", recordId: q, revision: 1 },
    403,
  );
  const proof = (await a.call(root + "/claim", {})).proof,
    proofB = (await b.call(root + "/claim", {})).proof;
  assert.equal(proof.host, "_upbi." + hostname);
  assert.notEqual(proof.value, proofB.value);
  await assert.rejects(
    verifyOwner(brain, hash(b.jar.get("upbi_actor")!), async () => [
      [proof.value],
    ]),
    /TXT record/,
  );
  await verifyOwner(brain, actor, async (host: string) => {
    assert.equal(host, proof.host);
    return [[proof.value]];
  });
  const claimed = await state();
  assert.equal(claimed.role, "owner");
  assert.ok(JSON.stringify(claimed).includes(privateText));
  assert.equal((await state(b)).role, "contributor");
  console.log(
    "PASS Contributor-private evidence, one owner, and independent DNS challenges (TXT resolver fixture)",
  );
  const company = claimed.records.find((r) => r.id === brain)!;
  await a.call(root + "/review", {
    recordId: brain,
    action: "approve",
    findingId: company.findings[0].id,
    revision: company.revision,
  });
  await a.call(root + "/review", { recordId: q, action: "defer" });
  assert.equal((await state()).deferred, true);
  const issued = (
      await a.call(root + "/grant", { recordIds: [brain], days: 7 })
    ).brain as WebsiteBrain,
    grant = issued.grants[0],
    token = a.jar.get("upbi_web_support")!,
    client = support(base, token);
  const before = await client.companyAnswer();
  assert.equal(before.known, false);
  assert.deepEqual(await a.call(root + "/answer"), before);
  const approved =
    "For catering questions, contact the events desk through the inquiry form.";
  const update = {
    recordId: q,
    action: "approve",
    revision: 1,
    value: approved,
    source: "Signed contact guide",
    excerpt: "Private operating instructions for the events desk.",
    grantIds: [grant.id],
  };
  await a.call(root + "/review", update);
  assert.equal((await state()).deferred, false);
  assert.deepEqual(await client.companyAnswer(), {
    known: true,
    answer: approved,
  });
  assert.deepEqual(await a.call(root + "/answer"), {
    known: true,
    answer: approved,
  });
  const corrected = await a.call(root + "/review", {
    ...update,
    revision: (await state()).records.find((r) => r.id === q)!.revision,
    value: approved + " Ask for events.",
  });
  await a.call(root + "/review", update, 409);
  const current = corrected.brain.records.find(
    (r: { id: string }) => r.id === q,
  );
  const appRead = async (path: string) => {
    const res = await fetch(base + "/api/v1/" + path, {
      headers: { Authorization: "Bearer " + token },
    });
    return { status: res.status, data: await res.json() };
  };
  const payload = await appRead("records/" + q + "?profile=" + profileId);
  assert.deepEqual(Object.keys(payload.data).sort(), [
    "about",
    "body",
    "id",
    "revision",
    "type",
  ]);
  assert.ok(
    !JSON.stringify(await appRead("context?profile=" + profileId)).includes(
      privateText,
    ),
  );
  assert.deepEqual(
    (
      await appRead(
        "records/" +
          q +
          "/related?profile=" +
          profileId +
          "&relation=evidence%3AsupportedBy&direction=out",
      )
    ).data.items,
    [],
  );
  assert.deepEqual(
    (
      await appRead(
        "search?profile=" + profileId + "&q=" + encodeURIComponent(privateText),
      )
    ).data.items,
    [],
  );
  await b.call(root + "/answer", undefined, 403);
  await a.call(root + "/rescan", {});
  await scanNext(brain, actor, fixture);
  done = await state();
  const kept = done.records.find((r) => r.id === q)!;
  assert.equal(kept.value, current.value);
  assert.equal(kept.revision, current.revision);
  assert.ok(
    kept.findings.some((f) => f.status === "pending" && f.value !== kept.value),
  );
  assert.equal((await client.companyAnswer()).answer, kept.value);
  assert.ok(!JSON.stringify(await state(c)).includes(kept.value));
  await a.call(root + "/revoke", { grantId: grant.id });
  await a.call(root + "/answer", undefined, 401);
  await assert.rejects(client.companyAnswer(), /401/);
  console.log(
    "PASS Published app answer before and after approval, private evidence, stale edits, rescan conflict and revocation (live HTTP and PostgreSQL)",
  );
  const manual = (
    await a.call("/onboarding/companies", { name: "Canal Street Bakery" }, 201)
  ).brain as WebsiteBrain;
  assert.equal(manual.role, "owner");
  assert.equal(manual.pages.length, 0);
  assert.ok(manual.records.find((r) => r.id === manual.id)?.approved);
  await b.call("/onboarding/brains/" + manual.id, undefined, 404);
  const old = await fetch(base + "/review/onboarding.html", {
    redirect: "manual",
  });
  assert.equal(old.status, 308);
  assert.equal(new URL(old.headers.get("location")!, base).pathname, "/");
  console.log(
    "PASS Manual first run, tenant isolation and retired storyboard redirect",
  );
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
