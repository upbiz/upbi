import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { actorForUser } from "../auth";
import { siteOrigin } from "../auth/settings";
import { bad, HttpError, invalid, unavailable } from "../common";
import { type Db, lockBrain, transaction } from "../db";
import { limitedJson, sameOrigin } from "../requests";
import { currentUser, requireOwner } from "../site-access";
import { cloudBilling } from "./credits";

export const stripeVersion = "2026-11-18.endive" as const;
const configurationError = () =>
  new HttpError(
    503,
    "billing_unconfigured",
    "Test billing is awaiting configuration.",
  );
const retry = () =>
  new HttpError(
    503,
    "billing_retry",
    "Billing is temporarily unavailable. Try again.",
  );
const active = () =>
  new HttpError(
    409,
    "subscription_exists",
    "This workspace already has a subscription or an open checkout.",
  );

type Binding = {
  id: string;
  brain: string;
  plan: string;
  stripe_price: string;
  monthly_cents: number;
  allowance: number;
  return_url: string;
  expires_at: Date;
  prior_customer: string | null;
  state: "pending" | "linked" | "expired" | "ended";
  stripe_session: string | null;
  stripe_subscription: string | null;
  stripe_customer: string | null;
};

function stripeClient() {
  if (!cloudBilling()) throw unavailable();
  const key = process.env.STRIPE_TEST_SECRET_KEY;
  if (
    !key?.startsWith("sk_test_") ||
    !process.env.STRIPE_TEST_WEBHOOK_SECRET?.startsWith("whsec_") ||
    !siteOrigin()
  )
    throw configurationError();
  return new Stripe(key, {
    apiVersion: stripeVersion,
    maxNetworkRetries: 1,
    timeout: 5500,
    httpClient: Stripe.createFetchHttpClient(globalThis.fetch),
  });
}

/** Stripe errors can carry a request payload. Expose a retryable status without logging provider data. */
async function remote<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch {
    throw retry();
  }
}
const stripeId = (v: string | { id: string } | null | undefined) =>
  typeof v === "string" ? v : v?.id;
function hostedUrl(input: string | null, hostname: string) {
  if (!input) throw retry();
  const url = new URL(input);
  if (
    url.protocol !== "https:" ||
    url.host !== hostname ||
    url.username ||
    url.password
  )
    throw retry();
  return url.href;
}

export async function billingOwnerRequest(req: Request) {
  sameOrigin(req);
  const user = await currentUser(req.headers);
  if (!user) throw invalid();
  const body = await limitedJson(req, 2000);
  if (typeof body.brain !== "string" || !body.brain || body.brain.length > 180)
    throw bad();
  return {
    brain: body.brain as string,
    actor: actorForUser(user.id),
    plan: body.plan as unknown,
  };
}

async function reserve(
  stripe: Stripe,
  actor: string,
  brain: string,
  plan: string,
) {
  return transaction(async (db) => {
    await lockBrain(db, brain);
    await requireOwner(db, brain, actor);
    const existing = (
      await db.query<Binding>(
        "SELECT * FROM cloud_stripe_checkouts WHERE brain=$1 AND state IN ('pending','linked')",
        [brain],
      )
    ).rows[0];
    if (existing) return existing.id;
    if (
      (
        await db.query(
          "SELECT 1 FROM cloud_billing_periods WHERE brain=$1 AND period_end>now() LIMIT 1",
          [brain],
        )
      ).rowCount
    )
      throw active();
    const choice = (
      await db.query(
        "SELECT * FROM cloud_billing_plans WHERE id=$1 AND enabled",
        [plan],
      )
    ).rows[0];
    if (!choice) throw unavailable();
    if (
      !choice.stripe_price_id ||
      !Number.isSafeInteger(choice.monthly_cents) ||
      choice.monthly_cents <= 0 ||
      !Number.isSafeInteger(choice.included_credits) ||
      choice.included_credits <= 0
    )
      throw configurationError();
    const price = await remote(stripe.prices.retrieve(choice.stripe_price_id));
    if (
      price.livemode !== false ||
      !price.active ||
      price.id !== choice.stripe_price_id ||
      price.currency !== "usd" ||
      price.billing_scheme !== "per_unit" ||
      price.unit_amount !== choice.monthly_cents ||
      price.recurring?.interval !== "month" ||
      price.recurring.interval_count !== 1 ||
      price.recurring.usage_type !== "licensed"
    )
      throw configurationError();
    const id = randomUUID(),
      returnURL =
        siteOrigin() + "/workspace/" + encodeURIComponent(brain) + "/billing";
    await db.query(
      `INSERT INTO cloud_stripe_checkouts(id,brain,actor,plan,label,stripe_price,monthly_cents,allowance,return_url,prior_customer)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,(SELECT stripe_customer FROM cloud_stripe_checkouts
      WHERE brain=$2 AND stripe_customer IS NOT NULL ORDER BY created_at DESC LIMIT 1))`,
      [
        id,
        brain,
        actor,
        plan,
        choice.label,
        choice.stripe_price_id,
        choice.monthly_cents,
        choice.included_credits,
        returnURL,
      ],
    );
    return id;
  });
}

function matchesSession(s: Stripe.Checkout.Session, row: Binding) {
  return (
    s.livemode === false &&
    s.mode === "subscription" &&
    s.client_reference_id === row.id &&
    s.metadata?.upbi_checkout === row.id &&
    (!row.stripe_session || s.id === row.stripe_session)
  );
}

async function linkSession(
  db: Db,
  row: Binding,
  session: Stripe.Checkout.Session,
) {
  const customer = stripeId(session.customer),
    subscription = stripeId(session.subscription);
  if (
    !matchesSession(session, row) ||
    session.status !== "complete" ||
    !customer ||
    !subscription ||
    (row.prior_customer && customer !== row.prior_customer) ||
    (row.stripe_customer && customer !== row.stripe_customer) ||
    (row.stripe_subscription && subscription !== row.stripe_subscription)
  )
    throw retry();
  await db.query(
    "UPDATE cloud_stripe_checkouts SET stripe_session=$2,stripe_customer=$3,stripe_subscription=$4,state='linked' WHERE id=$1 AND state='pending'",
    [row.id, session.id, customer, subscription],
  );
  return { customer, subscription };
}

export async function checkout(
  actor: string,
  brain: string,
  plan: unknown,
): Promise<{ url: string }> {
  if (typeof plan !== "string" || !plan || plan.length > 100) throw bad();
  if (plan === "scale") throw unavailable();
  const stripe = stripeClient();
  // A stale checkout can be reconciled on demand even if its expiration webhook was delayed.
  for (let attempt = 0; attempt < 2; attempt++) {
    const id = await reserve(stripe, actor, brain, plan);
    const result = await transaction(async (db) => {
      await lockBrain(db, brain);
      await requireOwner(db, brain, actor);
      const row = (
        await db.query<Binding>(
          "SELECT * FROM cloud_stripe_checkouts WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (row.state === "ended" || row.state === "expired") return "retry";
      if (row.state === "linked") {
        const sub = await remote(
          stripe.subscriptions.retrieve(row.stripe_subscription!),
        );
        if (
          sub.livemode !== false ||
          stripeId(sub.customer) !== row.stripe_customer
        )
          throw retry();
        if (!["canceled", "incomplete_expired"].includes(sub.status))
          return "exists";
        await db.query(
          "UPDATE cloud_stripe_checkouts SET state='ended' WHERE id=$1",
          [id],
        );
        return "retry";
      }
      const expiry = Math.floor(row.expires_at.getTime() / 1000);
      if (!row.stripe_session && expiry <= Date.now() / 1000 + 31 * 60) {
        // The app only releases a hosted URL after its session ID is committed.
        await db.query(
          "UPDATE cloud_stripe_checkouts SET state='expired' WHERE id=$1",
          [id],
        );
        return "retry";
      }
      const s = row.stripe_session
        ? await remote(stripe.checkout.sessions.retrieve(row.stripe_session))
        : await remote(
            stripe.checkout.sessions.create(
              {
                mode: "subscription",
                line_items: [{ price: row.stripe_price, quantity: 1 }],
                allowed_payment_method_types: ["card"],
                adaptive_pricing: { enabled: false },
                client_reference_id: id,
                metadata: { upbi_checkout: id },
                subscription_data: { metadata: { upbi_checkout: id } },
                ...(row.prior_customer ? { customer: row.prior_customer } : {}),
                success_url: row.return_url + "?billing=success",
                cancel_url: row.return_url + "?billing=canceled",
                expires_at: expiry,
              },
              { idempotencyKey: "upbi-checkout-" + id },
            ),
          );
      if (!matchesSession(s, row)) throw retry();
      if (!row.stripe_session)
        await db.query(
          "UPDATE cloud_stripe_checkouts SET stripe_session=$2 WHERE id=$1",
          [id, s.id],
        );
      if (s.status === "complete") {
        await linkSession(db, row, s);
        return "exists";
      }
      if (s.status === "expired") {
        await db.query(
          "UPDATE cloud_stripe_checkouts SET state='expired' WHERE id=$1",
          [id],
        );
        return "retry";
      }
      if (s.status !== "open") throw retry();
      if (row.plan !== plan) return "exists";
      return { url: hostedUrl(s.url, "checkout.stripe.com") };
    });
    if (result === "exists") throw active();
    if (result !== "retry") return result;
  }
  throw retry();
}

export async function portal(actor: string, brain: string) {
  const stripe = stripeClient();
  return transaction(async (db) => {
    await requireOwner(db, brain, actor);
    const row = (
      await db.query<Binding>(
        "SELECT * FROM cloud_stripe_checkouts WHERE brain=$1 AND stripe_customer IS NOT NULL ORDER BY created_at DESC LIMIT 1",
        [brain],
      )
    ).rows[0];
    if (!row) throw unavailable();
    // Enable the activities this billing contract supports, independently of Stripe's account-wide portal defaults.
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtext('upbi cloud stripe portal'))",
    );
    let config = (
      await db.query<{ configuration: string }>(
        "SELECT configuration FROM cloud_stripe_portal WHERE singleton",
      )
    ).rows[0]?.configuration;
    if (!config) {
      const created = await remote(
        stripe.billingPortal.configurations.create(
          {
            name: "UPBI Cloud test subscriptions",
            features: {
              invoice_history: { enabled: true },
              payment_method_update: { enabled: true },
              subscription_cancel: { enabled: true, mode: "at_period_end" },
              subscription_update: { enabled: false },
            },
          },
          { idempotencyKey: "upbi-cloud-test-portal-v1" },
        ),
      );
      if (created.livemode !== false) throw retry();
      config = created.id;
      await db.query(
        "INSERT INTO cloud_stripe_portal(configuration) VALUES($1)",
        [config],
      );
    }
    const session = await remote(
      stripe.billingPortal.sessions.create({
        customer: row.stripe_customer!,
        configuration: config,
        return_url:
          siteOrigin() + "/workspace/" + encodeURIComponent(brain) + "/billing",
      }),
    );
    if (session.livemode !== false || session.customer !== row.stripe_customer)
      throw retry();
    return { url: hostedUrl(session.url, "billing.stripe.com") };
  });
}

async function rawPayload(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw bad();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    length += value.length;
    if (length > 1024 * 1024) {
      await reader.cancel();
      throw new HttpError(413, "too_large", "Webhook payload is too large.");
    }
    chunks.push(value);
  }
}

/** Only unprorated, single-price, fully paid monthly periods belong to this product. */
function paidLine(invoice: Stripe.Invoice, row: Binding) {
  const line = invoice.lines?.data?.[0],
    sub = stripeId(invoice.parent?.subscription_details?.subscription);
  const outsideStripe = invoice.amount_paid_off_stripe ?? 0;
  if (
    invoice.parent?.type !== "subscription_details" ||
    !sub ||
    invoice.status !== "paid" ||
    !["subscription_create", "subscription_cycle"].includes(
      invoice.billing_reason ?? "",
    ) ||
    invoice.currency !== "usd" ||
    invoice.collection_method !== "charge_automatically" ||
    !Number.isSafeInteger(invoice.amount_paid) ||
    !Number.isSafeInteger(outsideStripe) ||
    outsideStripe < 0 ||
    invoice.amount_remaining !== 0 ||
    invoice.amount_paid - outsideStripe < row.monthly_cents ||
    !line ||
    invoice.lines.has_more ||
    invoice.lines.data.length !== 1 ||
    line.livemode !== false ||
    line.pricing?.type !== "price_details" ||
    stripeId(line.pricing.price_details?.price) !== row.stripe_price ||
    line.quantity !== 1 ||
    line.amount !== row.monthly_cents ||
    line.currency !== "usd" ||
    line.parent?.type !== "subscription_item_details" ||
    line.parent.subscription_item_details?.proration !== false ||
    line.parent.subscription_item_details.subscription !== sub
  )
    return;
  const { start, end } = line.period;
  const days = (end - start) / 86400;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start <= 0 ||
    days < 27 ||
    days > 32
  )
    return;
  return { start, end, sub };
}

async function paidInvoice(
  db: Db,
  stripe: Stripe,
  row: Binding,
  invoice: Stripe.Invoice,
) {
  const period = paidLine(invoice, row);
  const customer = stripeId(invoice.customer);
  if (!period || !customer || row.state === "expired") return;
  if (!row.stripe_session) throw retry();
  const session = await remote(
    stripe.checkout.sessions.retrieve(row.stripe_session),
  );
  if (
    !matchesSession(session, row) ||
    stripeId(session.subscription) !== period.sub ||
    stripeId(session.customer) !== customer
  )
    return;
  if (session.status !== "complete") throw retry();
  const sub = await remote(stripe.subscriptions.retrieve(period.sub));
  if (
    sub.livemode !== false ||
    sub.id !== period.sub ||
    stripeId(sub.customer) !== customer ||
    sub.metadata?.upbi_checkout !== row.id ||
    sub.items?.has_more ||
    sub.items?.data?.length !== 1 ||
    sub.items.data[0].price.id !== row.stripe_price ||
    sub.items.data[0].quantity !== 1
  )
    return;
  if (sub.status === "canceled") {
    // A paid month is still attributable when its notification arrives after cancellation.
    const paidAt = invoice.status_transitions?.paid_at,
      endedAt = sub.ended_at;
    if (!paidAt || !endedAt || paidAt > endedAt || period.start >= endedAt)
      return;
  } else if (sub.status !== "active") {
    if (["incomplete", "past_due"].includes(sub.status)) throw retry();
    return;
  } else if (row.state === "ended") return;
  await linkSession(db, row, session);
  if (sub.status === "canceled")
    await db.query(
      "UPDATE cloud_stripe_checkouts SET state='ended' WHERE id=$1",
      [row.id],
    );
  // A retry can never replenish spent credits. Older distinct periods can arrive after a renewal.
  await db.query(
    `INSERT INTO cloud_billing_periods
    (brain,period_start,period_end,plan,allowance,stripe_subscription,stripe_customer,invoice_id)
    SELECT $1,to_timestamp($2),to_timestamp($3),$4,$5,$6,$7,$8
    WHERE NOT EXISTS(SELECT 1 FROM cloud_billing_periods WHERE brain=$1 AND period_start<to_timestamp($3) AND period_end>to_timestamp($2))
    ON CONFLICT DO NOTHING`,
    [
      row.brain,
      period.start,
      period.end,
      row.plan,
      row.allowance,
      period.sub,
      customer,
      invoice.id,
    ],
  );
}

type BillingEvent =
  | Stripe.CheckoutSessionCompletedEvent
  | Stripe.CheckoutSessionExpiredEvent
  | Stripe.InvoicePaidEvent
  | Stripe.CustomerSubscriptionDeletedEvent;
async function handleEvent(stripe: Stripe, event: BillingEvent) {
  const object = event.data.object;
  const binding =
    event.type === "invoice.paid"
      ? event.data.object.parent?.subscription_details?.metadata?.upbi_checkout
      : object.metadata?.upbi_checkout;
  if (
    object.livemode !== false ||
    typeof binding !== "string" ||
    binding.length > 100
  )
    return;
  await transaction(async (db) => {
    const known = (
      await db.query<{ brain: string }>(
        "SELECT brain FROM cloud_stripe_checkouts WHERE id=$1",
        [binding],
      )
    ).rows[0];
    if (!known) return;
    await lockBrain(db, known.brain);
    const row = (
      await db.query<Binding>(
        "SELECT * FROM cloud_stripe_checkouts WHERE id=$1 FOR UPDATE",
        [binding],
      )
    ).rows[0];
    if (event.type === "invoice.paid") {
      if (
        (
          await db.query(
            "SELECT 1 FROM cloud_billing_periods WHERE invoice_id=$1",
            [object.id],
          )
        ).rowCount
      )
        return;
      return paidInvoice(db, stripe, row, event.data.object);
    }
    if (row.state === "ended" || row.state === "expired") return;
    if (!row.stripe_session) throw retry();
    if (event.type === "customer.subscription.deleted") {
      const sub = event.data.object;
      if (sub.status !== "canceled" && sub.status !== "incomplete_expired")
        return;
      const session = await remote(
        stripe.checkout.sessions.retrieve(row.stripe_session),
      );
      if (
        !matchesSession(session, row) ||
        session.status !== "complete" ||
        stripeId(session.subscription) !== sub.id ||
        stripeId(session.customer) !== stripeId(sub.customer)
      )
        return;
      await linkSession(db, row, session);
      await db.query(
        "UPDATE cloud_stripe_checkouts SET state='ended' WHERE id=$1",
        [binding],
      );
      return;
    }
    const s = event.data.object;
    if (!matchesSession(s, row)) return;
    if (event.type === "checkout.session.completed") {
      await linkSession(db, row, s);
    } else if (s.status === "expired" && row.state === "pending") {
      const current = await remote(stripe.checkout.sessions.retrieve(s.id));
      if (!matchesSession(current, row)) return;
      if (current.status === "expired")
        await db.query(
          "UPDATE cloud_stripe_checkouts SET state='expired' WHERE id=$1",
          [binding],
        );
      if (current.status === "complete") await linkSession(db, row, current);
    }
  });
}

export async function stripeWebhook(req: Request) {
  const stripe = stripeClient(),
    signature = req.headers.get("stripe-signature");
  if (!signature) throw bad();
  const body = await rawPayload(req);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_TEST_WEBHOOK_SECRET!,
      300,
    );
  } catch {
    throw bad();
  }
  if (event.livemode !== false || event.object !== "event" || !event.id)
    throw bad();
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.expired":
    case "customer.subscription.deleted":
    case "invoice.paid":
      if (event.api_version !== stripeVersion)
        throw new HttpError(
          400,
          "stripe_version",
          "Use the configured Stripe webhook version.",
        );
      await handleEvent(stripe, event);
  }
  return { received: true };
}
