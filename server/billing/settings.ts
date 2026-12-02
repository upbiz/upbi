import { z } from "zod";
import { siteOrigin, actorForUser } from "../auth/settings";
import { bad, digest, forbidden, HttpError, unavailable } from "../common";
import type { Db } from "../db";
import { adminRole, audit, requireOwner } from "../site-access";
import {
  activePeriod,
  cloudBilling,
  modelKeys,
  type Provider,
} from "./credits";

type User = { id: string; email: string; emailVerified: boolean };
export type AdminPlan = {
  id: string;
  label: string;
  monthlyCents: number | null;
  includedCredits: number | null;
  stripePriceId: string | null;
  enabled: boolean;
};
export type AdminModel = {
  provider: Provider;
  model: string;
  credits: number;
  active: boolean;
};
export type PublicPlan = Pick<
  AdminPlan,
  "id" | "label" | "monthlyCents" | "includedCredits"
>;

const providers = ["gemini", "openai", "anthropic"] as const;
const priceId = z
  .string()
  .regex(/^price_[A-Za-z0-9_]{1,120}$/)
  .nullable();
const revision = z.string().regex(/^[a-f0-9]{64}$/i);
const planEdit = z.strictObject({
  action: z.literal("plan"),
  expected: revision,
  id: z.enum(["starter", "growth", "scale"]),
  label: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  monthlyCents: z.number().int().min(1).max(99_999_999).nullable(),
  includedCredits: z.number().int().min(1).max(2_147_483_647).nullable(),
  stripePriceId: priceId,
  enabled: z.boolean(),
});
const modelEdit = z.strictObject({
  action: z.literal("models"),
  expected: revision,
  active: z.enum(providers).nullable(),
  models: z
    .array(
      z.strictObject({
        provider: z.enum(providers),
        model: z
          .string()
          .trim()
          .max(101)
          .regex(/^(?:[A-Za-z0-9][A-Za-z0-9._:-]{0,100})?$/),
        credits: z.number().int().min(1).max(100),
      }),
    )
    .length(3),
});
const planSql = `SELECT id,label,monthly_cents AS "monthlyCents",included_credits AS "includedCredits",stripe_price_id AS "stripePriceId",enabled
  FROM cloud_billing_plans ORDER BY CASE id WHEN 'starter' THEN 1 WHEN 'growth' THEN 2 ELSE 3 END,id`;
const modelSql = `SELECT provider,model,credits,active FROM cloud_model_settings ORDER BY provider`;

function readiness() {
  return {
    cloud: cloudBilling(),
    origin: !!siteOrigin(),
    stripeKey: !!process.env.STRIPE_TEST_SECRET_KEY?.startsWith("sk_test_"),
    stripeWebhook:
      !!process.env.STRIPE_TEST_WEBHOOK_SECRET?.startsWith("whsec_"),
    modelKeys: {
      gemini: !!process.env[modelKeys.gemini]?.trim(),
      openai: !!process.env[modelKeys.openai]?.trim(),
      anthropic: !!process.env[modelKeys.anthropic]?.trim(),
    },
  };
}
function checkoutReady() {
  const r = readiness();
  return r.cloud && r.origin && r.stripeKey && r.stripeWebhook;
}

async function catalog(db: Db) {
  const plans = (await db.query<AdminPlan>(planSql)).rows;
  const models = (await db.query<AdminModel>(modelSql)).rows;
  return { plans, models };
}

function publishedRates(models: AdminModel[]) {
  return models
    .map(({ provider, credits }) => ({ provider, credits }))
    .sort(
      (a, b) => providers.indexOf(a.provider) - providers.indexOf(b.provider),
    );
}

export async function publicPricing(db: Db) {
  const { plans, models } = await catalog(db);
  return {
    plans: plans
      .filter((p) => p.enabled)
      .map(({ id, label, monthlyCents, includedCredits }) => ({
        id,
        label,
        monthlyCents,
        includedCredits,
      })),
    rates: publishedRates(models),
    trialPages: 20,
    scanCredits: 1,
  };
}

async function authorizeAdmin(db: Db, user: User) {
  if (!(await adminRole(db, user))) throw forbidden();
}

async function adminState(db: Db) {
  const { plans, models } = await catalog(db);
  return {
    plans: plans.map((p) => ({ ...p, revision: digest(p) })),
    models,
    modelsRevision: digest(models),
    readiness: readiness(),
  };
}
export async function billingSettings(db: Db, user: User) {
  await authorizeAdmin(db, user);
  return adminState(db);
}
const stale = () =>
  new HttpError(
    409,
    "billing_settings_changed",
    "These settings changed since you opened them. Reload before editing.",
  );

export async function updateBillingSettings(
  db: Db,
  user: User,
  input: unknown,
) {
  await authorizeAdmin(db, user);
  const entry = z
    .discriminatedUnion("action", [planEdit, modelEdit])
    .safeParse(input);
  if (!entry.success) throw bad();
  await db.query(
    "SELECT pg_advisory_xact_lock(hashtext('upbi-cloud-billing-settings'))",
  );
  const data = entry.data;
  const { plans, models } = await catalog(db);
  if (data.action === "plan") {
    const old = plans.find((p) => p.id === data.id);
    if (!old) throw unavailable();
    if (digest(old) !== data.expected) throw stale();
    const { action, expected, ...next } = data;
    if (
      next.id === "scale"
        ? next.monthlyCents !== null ||
          next.includedCredits !== null ||
          next.stripePriceId !== null
        : next.monthlyCents === null || next.includedCredits === null
    )
      throw bad();
    if (
      next.stripePriceId &&
      plans.some(
        (p) => p.id !== next.id && p.stripePriceId === next.stripePriceId,
      )
    )
      throw new HttpError(
        409,
        "price_in_use",
        "Another plan uses this Stripe Price ID.",
      );
    if (digest(old) !== digest(next)) {
      await db.query(
        "UPDATE cloud_billing_plans SET label=$2,monthly_cents=$3,included_credits=$4,stripe_price_id=$5,enabled=$6 WHERE id=$1",
        [
          next.id,
          next.label,
          next.monthlyCents,
          next.includedCredits,
          next.stripePriceId,
          next.enabled,
        ],
      );
      await audit(
        db,
        user.id,
        "update billing plan",
        JSON.stringify({ id: next.id, before: old, after: next }),
      );
    }
  } else {
    if (digest(models) !== data.expected) throw stale();
    if (new Set(data.models.map((m) => m.provider)).size !== providers.length)
      throw bad();
    const next = data.models
      .map((m) => ({ ...m, active: m.provider === data.active }))
      .sort((a, b) => a.provider.localeCompare(b.provider));
    const chosen = next.find((m) => m.active);
    if (chosen && (!chosen.model || !readiness().modelKeys[chosen.provider]))
      throw new HttpError(
        422,
        "model_unconfigured",
        "Set the model ID and its server API key before selecting a provider.",
      );
    if (digest(models) !== digest(next)) {
      await db.query(
        "UPDATE cloud_model_settings SET active=false WHERE active",
      );
      for (const model of next)
        await db.query(
          "UPDATE cloud_model_settings SET model=$2,credits=$3,active=$4 WHERE provider=$1",
          [model.provider, model.model, model.credits, model.active],
        );
      await audit(
        db,
        user.id,
        "update billing models",
        JSON.stringify({ before: models, after: next }),
      );
    }
  }
  return adminState(db);
}

type UsageRow = {
  at: Date;
  operation: string;
  provider: Provider | null;
  model: string | null;
  page: string | null;
  state: "reserved" | "complete" | "failed";
  credits: number;
  inputTokens: number | null;
  outputTokens: number | null;
};
export async function ownerBilling(
  db: Db,
  brain: string,
  user: Pick<User, "id">,
) {
  await requireOwner(db, brain, actorForUser(user.id));
  const name = (
    await db.query<{ name: string }>("SELECT name FROM brains WHERE id=$1", [
      brain,
    ])
  ).rows[0].name;
  const period = await activePeriod(db, brain);
  const { plans, models } = await catalog(db);
  const info = (
    await db.query<{
      trialUsed: boolean;
      pending: PublicPlan | null;
      linked: boolean;
      customer: boolean;
    }>(
      `SELECT
    EXISTS(SELECT 1 FROM cloud_scan_runs WHERE brain=$1 AND free) AS "trialUsed",
    (SELECT json_build_object('id',plan,'label',label,'monthlyCents',monthly_cents,'includedCredits',allowance)
       FROM cloud_stripe_checkouts WHERE brain=$1 AND state='pending' AND expires_at>now() LIMIT 1) AS pending,
    EXISTS(SELECT 1 FROM cloud_stripe_checkouts WHERE brain=$1 AND state='linked') AS linked,
    EXISTS(SELECT 1 FROM cloud_stripe_checkouts WHERE brain=$1 AND stripe_customer IS NOT NULL) AS customer`,
      [brain],
    )
  ).rows[0];
  const rows = (
    await db.query<UsageRow>(
      `SELECT u.recorded_at AS at,CASE WHEN u.work_key='scan' THEN 'Website scan' ELSE 'AI extraction' END AS operation,
    u.provider,u.model,p.title AS page,u.state,u.credits, u.provider_usage->'inputTokens' AS "inputTokens",u.provider_usage->'outputTokens' AS "outputTokens"
    FROM cloud_credit_usage u LEFT JOIN website_pages p ON p.brain=u.brain AND p.run_id=u.run_id AND p.id=u.work_key
    WHERE u.brain=$1 ORDER BY u.recorded_at DESC,u.run_id,u.work_key LIMIT 30`,
      [brain],
    )
  ).rows;
  const ready = checkoutReady();
  return {
    name,
    cloud: cloudBilling(),
    trialUsed: info.trialUsed,
    portal: ready && info.customer,
    pending: info.pending?.id ?? null,
    subscription: period
      ? {
          plan: plans.find((p) => p.id === period.plan)?.label ?? period.plan,
          allowance: period.allowance as number,
          spent: period.spent as number,
          ends: (period.period_end as Date).toISOString(),
        }
      : null,
    linked: info.linked,
    plans: plans
      .filter((p) => p.enabled || p.id === info.pending?.id)
      .map((p) => {
        const agreement = info.pending?.id === p.id ? info.pending : null;
        const { id, label, monthlyCents, includedCredits } = agreement ?? p;
        const canCheckout =
          ready &&
          (!!p.stripePriceId || !!agreement) &&
          !info.linked &&
          !period &&
          (!info.pending || !!agreement);
        return { id, label, monthlyCents, includedCredits, canCheckout };
      }),
    model: models.find((m) => m.active)?.provider ?? null,
    rates: publishedRates(models),
    usage: rows.map((r) => ({ ...r, at: r.at.toISOString() })),
  };
}
export type BillingSettingsState = Awaited<ReturnType<typeof billingSettings>>;
export type OwnerBillingState = Awaited<ReturnType<typeof ownerBilling>>;
