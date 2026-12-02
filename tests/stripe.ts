import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { Pool } from "pg";
import Stripe from "stripe";
import { POST as checkout } from "../app/api/billing/checkout/route";
import { POST as portal } from "../app/api/billing/portal/route";
import { POST as webhook } from "../app/api/billing/webhook/route";
import { migrate } from "../scripts/migrate";
import { actorForUser, identity, userSession } from "../server/auth";
import { activePeriod } from "../server/billing/credits";
import { stripeVersion } from "../server/billing/stripe";
import { pool, transaction } from "../server/db";
import { startCompany } from "../server/website/store";

const origin = "http://127.0.0.1:4387",
  amount = 2000,
  key = "sk_test_local_fixture",
  signing = "whsec_local_fixture";
const signer = new Stripe(key);
function event(type: string, object: object) {
  return {
    id: "evt_" + randomUUID(),
    object: "event",
    type,
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    api_version: stripeVersion,
    data: { object },
  };
}
async function deliver(
  body: object,
  options: { secret?: string; timestamp?: number; tamper?: boolean } = {},
) {
  const raw = JSON.stringify(body);
  const signature = signer.webhooks.generateTestHeaderString({
    payload: raw,
    secret: options.secret ?? signing,
    timestamp: options.timestamp,
  });
  return (
    await webhook(
      new Request(origin + "/api/billing/webhook", {
        method: "POST",
        headers: { "stripe-signature": signature },
        body: raw + (options.tamper ? " " : ""),
      }),
    )
  ).status;
}

async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname),
    "Use a loopback test database.",
  );
  const admin = new Pool({ connectionString: url.href }),
    dbName = "upbi_stripe_" + randomUUID().replaceAll("-", "");
  const previousFetch = globalThis.fetch;
  await admin.query("CREATE DATABASE " + dbName);
  try {
    url.pathname = "/" + dbName;
    Object.assign(process.env, {
      DATABASE_URL: url.href,
      UPBI_BASE_URL: origin,
      UPBI_CLOUD_BILLING: "1",
      BETTER_AUTH_SECRET: randomBytes(40).toString("base64url"),
      RESEND_API_KEY: "fixture",
      STRIPE_TEST_SECRET_KEY: key,
      STRIPE_TEST_WEBHOOK_SECRET: signing,
    });
    await migrate();
    await pool().query(
      "UPDATE cloud_billing_plans SET monthly_cents=$1,included_credits=300,stripe_price_id='price_month' WHERE id='starter'",
      [amount],
    );
    let emailLink = "",
      priceAmount = amount,
      priceCurrency = "usd",
      portalConfigs = 0,
      paidStatus = "active",
      disconnect = false;
    const endedAt = Math.floor(Date.now() / 1000);
    type LocalSession = {
      id: string;
      object: string;
      livemode: boolean;
      client_reference_id: string;
      metadata: { upbi_checkout: string };
      mode: string;
      status: string;
      customer: string | null;
      subscription: string | null;
      url: string;
    };
    const sessions = new Map<string, LocalSession>(),
      idempotency = new Map<string, LocalSession>();
    let selected!: LocalSession;
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init),
        u = new URL(req.url);
      if (u.href === "https://api.resend.com/emails") {
        emailLink = (await req.json()).text.split("\n\n")[1];
        return Response.json({ id: "local-message" });
      }
      assert.equal(
        u.origin,
        "https://api.stripe.com",
        "All outgoing calls must terminate in this fixture",
      );
      assert.equal(req.headers.get("stripe-version"), stripeVersion);
      const params = new URLSearchParams(await req.text());
      if (u.pathname === "/v1/prices/price_month")
        return Response.json({
          object: "price",
          id: "price_month",
          active: true,
          livemode: false,
          currency: priceCurrency,
          billing_scheme: "per_unit",
          unit_amount: priceAmount,
          recurring: {
            interval: "month",
            interval_count: 1,
            usage_type: "licensed",
          },
        });
      if (u.pathname === "/v1/checkout/sessions" && req.method === "POST") {
        const binding = params.get("client_reference_id")!;
        assert.equal(params.get("metadata[upbi_checkout]"), binding);
        assert.equal(
          params.get("subscription_data[metadata][upbi_checkout]"),
          binding,
        );
        assert.equal(params.get("line_items[0][price]"), "price_month");
        assert.equal(params.get("line_items[0][quantity]"), "1");
        assert.equal(params.get("mode"), "subscription");
        assert.equal(params.get("allowed_payment_method_types[0]"), "card");
        assert.ok(
          params.get("success_url")?.endsWith("/billing?billing=success"),
        );
        assert.equal(
          req.headers.get("idempotency-key"),
          "upbi-checkout-" + binding,
        );
        if (!idempotency.has(binding)) {
          const id = "cs_test_" + randomUUID();
          selected = {
            id,
            object: "checkout.session",
            livemode: false,
            mode: "subscription",
            status: "open",
            customer: null,
            subscription: null,
            client_reference_id: binding,
            metadata: { upbi_checkout: binding },
            url: "https://checkout.stripe.com/c/pay/" + id,
          };
          sessions.set(id, selected);
          idempotency.set(binding, selected);
        }
        selected = idempotency.get(binding)!;
        if (disconnect)
          throw new Error(
            "Simulated lost response after remote Checkout creation",
          );
        return Response.json(selected);
      }
      if (u.pathname.startsWith("/v1/checkout/sessions/"))
        return Response.json(sessions.get(u.pathname.split("/").at(-1)!)!);
      if (u.pathname === "/v1/subscriptions/sub_owner")
        return Response.json({
          object: "subscription",
          id: "sub_owner",
          livemode: false,
          customer: "cus_owner",
          status: paidStatus,
          ended_at: paidStatus === "canceled" ? endedAt : null,
          metadata: selected.metadata,
          items: {
            has_more: false,
            data: [{ price: { id: "price_month" }, quantity: 1 }],
          },
        });
      if (u.pathname === "/v1/billing_portal/configurations") {
        assert.equal(
          params.get("features[subscription_cancel][mode]"),
          "at_period_end",
        );
        assert.equal(
          params.get("features[subscription_update][enabled]"),
          "false",
        );
        portalConfigs++;
        return Response.json({ id: "bpc_month", livemode: false });
      }
      if (u.pathname === "/v1/billing_portal/sessions") {
        assert.equal(params.get("customer"), "cus_owner");
        assert.equal(params.get("configuration"), "bpc_month");
        return Response.json({
          id: "bps_test",
          livemode: false,
          customer: "cus_owner",
          url: "https://billing.stripe.com/p/session/test",
        });
      }
      throw new Error("Unexpected Stripe fixture operation");
    };
    async function login(email: string) {
      const auth = identity();
      const sent = await auth.handler(
        new Request(origin + "/api/auth/sign-in/magic-link", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ email, callbackURL: "/workspace" }),
        }),
      );
      assert.equal(sent.status, 200);
      const res = await auth.handler(new Request(emailLink));
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      const s = await userSession(new Headers({ cookie }));
      assert.ok(s);
      return { cookie, actor: actorForUser(s.user.id) };
    }
    const owner = await login("owner@stripe.example.invalid"),
      outsider = await login("visitor@stripe.example.invalid");
    const brain = await transaction((db) =>
      startCompany(db, origin, owner.actor, { name: "Local billing fixture" }),
    );
    const request = (
      route: "checkout" | "portal",
      cookie = owner.cookie,
      body: Record<string, unknown> = { brain, plan: "starter" },
      requestOrigin = origin,
    ) =>
      (route === "checkout" ? checkout : portal)(
        new Request(origin + "/api/billing/" + route, {
          method: "POST",
          headers: {
            origin: requestOrigin,
            cookie,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        }),
      );
    const count = async () =>
      Number(
        (await pool().query("SELECT count(*) FROM cloud_billing_periods"))
          .rows[0].count,
      );
    assert.equal((await request("checkout", "")).status, 401);
    assert.equal((await request("checkout", outsider.cookie)).status, 404);
    assert.equal(
      (
        await request(
          "checkout",
          owner.cookie,
          { brain, plan: "starter" },
          "https://other.invalid",
        )
      ).status,
      403,
    );
    assert.equal(
      (await request("checkout", owner.cookie, { brain, plan: "scale" }))
        .status,
      404,
    );
    assert.equal((await request("portal")).status, 404);
    process.env.UPBI_CLOUD_BILLING = "0";
    assert.equal((await request("checkout")).status, 404);
    process.env.UPBI_CLOUD_BILLING = "1";
    process.env.STRIPE_TEST_SECRET_KEY = "sk_live_rejected_fixture";
    assert.equal((await request("checkout")).status, 503);
    process.env.STRIPE_TEST_SECRET_KEY = key;
    priceAmount = 1;
    assert.equal((await request("checkout")).status, 503);
    priceAmount = amount;
    priceCurrency = "eur";
    assert.equal((await request("checkout")).status, 503);
    priceCurrency = "usd";
    disconnect = true;
    assert.equal((await request("checkout")).status, 503);
    assert.equal(sessions.size, 1);
    disconnect = false;
    const [first, second] = await Promise.all([
      request("checkout"),
      request("checkout"),
    ]);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(await first.json(), await second.json());
    assert.equal(sessions.size, 1);
    const expiring = { ...selected, status: "expired" };
    Object.assign(selected, expiring);
    assert.equal(
      await deliver(event("checkout.session.expired", expiring)),
      200,
    );
    assert.equal((await request("checkout")).status, 200);
    assert.equal(sessions.size, 2, "An expired checkout can be replaced once");
    const complete = {
      ...selected,
      status: "complete",
      customer: "cus_owner",
      subscription: "sub_owner",
    };
    Object.assign(selected, complete);
    // Change the catalog after checkout. Existing subscribers keep their agreed allowance and price.
    await pool().query(
      "UPDATE cloud_billing_plans SET monthly_cents=9900,included_credits=777 WHERE id='starter'",
    );
    const day = 86400,
      start = Math.floor(Date.now() / 1000) - day,
      end = start + 30 * day;
    function invoice(id: string, from: number, to: number) {
      return {
        object: "invoice",
        id,
        livemode: false,
        customer: "cus_owner",
        amount_paid: amount,
        amount_remaining: 0,
        currency: "usd",
        status: "paid",
        collection_method: "charge_automatically",
        billing_reason: "subscription_cycle",
        status_transitions: { paid_at: from },
        parent: {
          type: "subscription_details",
          subscription_details: {
            subscription: "sub_owner",
            metadata: selected.metadata,
          },
        },
        lines: {
          has_more: false,
          data: [
            {
              livemode: false,
              amount,
              currency: "usd",
              quantity: 1,
              period: { start: from, end: to },
              parent: {
                type: "subscription_item_details",
                subscription_item_details: {
                  subscription: "sub_owner",
                  proration: false,
                },
              },
              pricing: {
                type: "price_details",
                price_details: { price: "price_month" },
              },
            },
          ],
        },
      };
    }
    const current = invoice("in_test_current", start, end),
      paid = event("invoice.paid", current);
    const secondInvoice = invoice("in_test_older", start - 30 * day, start);
    assert.equal(await deliver(paid, { tamper: true }), 400);
    assert.equal(await deliver(paid, { secret: "whsec_wrong" }), 400);
    assert.equal(
      await deliver(paid, { timestamp: Math.floor(Date.now() / 1000) - 500 }),
      400,
    );
    assert.equal(await deliver({ ...paid, livemode: true }), 400);
    assert.equal(await deliver({ ...paid, api_version: "old" }), 400);
    assert.equal(await deliver(event("invoice.payment_failed", current)), 200);
    assert.equal(
      await deliver(
        event("invoice.paid", { ...current, amount_paid_off_stripe: amount }),
      ),
      200,
    );
    assert.equal(
      await deliver(
        event("invoice.paid", { ...current, customer: "cus_unrelated" }),
      ),
      200,
    );
    const wrongPrice = structuredClone(current);
    wrongPrice.lines.data[0].pricing.price_details.price = "price_unrelated";
    assert.equal(await deliver(event("invoice.paid", wrongPrice)), 200);
    const unknown = structuredClone(current);
    unknown.parent.subscription_details.metadata = {
      upbi_checkout: randomUUID(),
    };
    assert.equal(await deliver(event("invoice.paid", unknown)), 200);
    const wrongSub = structuredClone(current);
    wrongSub.parent.subscription_details.subscription = "sub_unrelated";
    assert.equal(await deliver(event("invoice.paid", wrongSub)), 200);
    paidStatus = "incomplete";
    assert.equal(await deliver(paid), 503);
    paidStatus = "active";
    assert.equal(await count(), 0);
    // The paid invoice can arrive before Checkout completion and before the earlier paid period.
    assert.equal(await deliver(paid), 200);
    assert.equal(
      await deliver(event("checkout.session.completed", complete)),
      200,
    );
    assert.equal(
      await deliver(
        event("checkout.session.expired", { ...complete, status: "expired" }),
      ),
      200,
    );
    await pool().query(
      "UPDATE cloud_billing_periods SET spent=17 WHERE invoice_id='in_test_current'",
    );
    assert.equal(await deliver(paid), 200);
    assert.equal(
      await deliver(
        event("invoice.paid", { ...current, id: "in_test_overlapping" }),
      ),
      200,
    );
    assert.equal(await deliver(event("invoice.paid", secondInvoice)), 200);
    assert.equal(await count(), 2);
    const period = await transaction((db) => activePeriod(db, brain));
    assert.equal(period.allowance, 300);
    assert.equal(period.spent, 17);
    assert.equal(period.invoice_id, "in_test_current");
    assert.equal((await request("checkout")).status, 409);
    assert.equal((await request("portal", outsider.cookie)).status, 404);
    assert.equal(
      (
        await request("portal", owner.cookie, {
          brain,
          customer: "cus_unrelated",
        })
      ).status,
      200,
    );
    assert.equal((await request("portal")).status, 200);
    assert.equal(portalConfigs, 1);
    const removed = {
      object: "subscription",
      id: "sub_owner",
      customer: "cus_owner",
      status: "canceled",
      metadata: selected.metadata,
      livemode: false,
    };
    paidStatus = "canceled";
    assert.equal(
      await deliver(event("customer.subscription.deleted", removed)),
      200,
    );
    assert.equal(
      await deliver(event("checkout.session.completed", complete)),
      200,
    );
    assert.equal(
      await deliver(
        event("invoice.paid", invoice("in_after_end", end, end + 30 * day)),
      ),
      200,
    );
    assert.equal(await count(), 2);
    assert.equal(
      await deliver(
        event(
          "invoice.paid",
          invoice("in_paid_before_end", start - 60 * day, start - 30 * day),
        ),
      ),
      200,
    );
    assert.equal(
      await count(),
      3,
      "A delayed, already-paid term can be recorded after a deletion notification",
    );
    assert.equal(
      (
        await pool().query(
          "SELECT state FROM cloud_stripe_checkouts WHERE stripe_session=$1",
          [selected.id],
        )
      ).rows[0].state,
      "ended",
    );
    assert.equal(
      (await request("checkout")).status,
      409,
      "The paid term stays available through its end",
    );
    // Move only the test clock represented by our fixture periods, independently of Stripe's event ordering.
    await pool().query(
      "UPDATE cloud_billing_periods SET period_start=period_start-interval '365 days',period_end=period_end-interval '365 days'",
    );
    assert.equal(await transaction((db) => activePeriod(db, brain)), undefined);
    await pool().query(
      "UPDATE cloud_billing_plans SET monthly_cents=$1 WHERE id='starter'",
      [amount],
    );
    assert.equal((await request("checkout")).status, 200);
    console.log(
      "Passed local Stripe billing: owner access, test-mode guard, price match, concurrent checkout, hosted portal, webhook signatures, paid-only periods, pinned credits, duplicate and reordered delivery, cancellation and expiry. Stripe and mail responses were fixtures.",
    );
  } finally {
    globalThis.fetch = previousFetch;
    await pool().end();
    try {
      await admin.query("DROP DATABASE " + dbName + " WITH (FORCE)");
    } finally {
      await admin.end();
    }
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Stripe acceptance failed");
  process.exitCode = 1;
});
