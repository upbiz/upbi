import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { transaction, pool } from "../server/db";
import { actorForUser } from "../server/auth/settings";
import {
  billingSettings,
  ownerBilling,
  publicPricing,
  updateBillingSettings,
} from "../server/billing/settings";
import { HttpError } from "../server/common";

const isStatus = (wanted: number) => (e: unknown) =>
  e instanceof HttpError && e.status === wanted;
async function main() {
  const cluster = new URL(process.env.DATABASE_URL!);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(cluster.hostname))
    throw Error("This test requires local PostgreSQL.");
  const id = "upbi_billing_settings_" + randomUUID().replaceAll("-", "");
  const root = new Pool({ connectionString: cluster.href });
  let created = false;
  try {
    await root.query("CREATE DATABASE " + id);
    created = true;
    cluster.pathname = "/" + id;
    Object.assign(process.env, {
      DATABASE_URL: cluster.href,
      UPBI_BASE_URL: "http://127.0.0.1:4127",
      UPBI_CLOUD_BILLING: "1",
      UPBI_FIRST_ADMIN_EMAIL: "",
      BETTER_AUTH_SECRET: "billing-fixture-".padEnd(48, "x"),
      GEMINI_API_KEY: "fixture-gemini-server-private",
      STRIPE_TEST_SECRET_KEY: "sk_test_fixture_private",
      STRIPE_TEST_WEBHOOK_SECRET: "whsec_fixture_private",
    });
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], {
      stdio: "pipe",
      env: process.env,
    });
    const admin = {
      id: "pricing-admin",
      email: "admin@example.test",
      emailVerified: true,
    };
    const member = {
      id: "team-member",
      email: "member@example.test",
      emailVerified: true,
    };
    const owner = {
      id: "market-owner",
      email: "owner@example.test",
      emailVerified: true,
    };
    const brain = "market",
      other = "studio";
    await transaction(async (db) => {
      await db.query("INSERT INTO site_admins(user_id) VALUES($1)", [admin.id]);
      for (const name of [brain, other]) {
        await db.query(
          "INSERT INTO brains(id,issuer,name,owner_hash) VALUES($1,'fixture',$1,$1)",
          [name],
        );
        await db.query(
          "INSERT INTO website_brains(brain,issuer,run_id) VALUES($1,'fixture','run')",
          [name],
        );
      }
      await db.query(
        'INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,$1,$2,true)',
        [member.id, member.email],
      );
      await db.query(
        "INSERT INTO website_members(brain,actor,role,member_user_id) VALUES ($1,$2,'owner',NULL),($1,$3,'viewer',$5),($4,$3,'owner',NULL)",
        [
          brain,
          actorForUser(owner.id),
          actorForUser(member.id),
          other,
          member.id,
        ],
      );
      await db.query(
        "INSERT INTO cloud_scan_runs(brain,run_id,free,page_limit) VALUES($1,'run',true,20)",
        [brain],
      );
      for (const name of [brain, other]) {
        await db.query(
          "INSERT INTO cloud_credit_usage(brain,run_id,work_key,state,provider,model,credits,provider_usage,request_id) VALUES($1,'run','p1','complete','gemini',$2,1,$3,$4)",
          [
            name,
            "model-" + name,
            JSON.stringify({
              inputTokens: 34,
              outputTokens: 12,
              privateDetail: "do-not-publish",
            }),
            "internal-provider-reference",
          ],
        );
      }
      await db.query(
        "INSERT INTO cloud_billing_periods(brain,period_start,period_end,plan,allowance,spent,stripe_subscription,stripe_customer,invoice_id) VALUES($1,now()-interval '1 day',now()+interval '29 days','starter',300,7,'sub_private','cus_private','inv_private')",
        [brain],
      );
    });
    const publicData = await transaction(publicPricing, true);
    assert.deepEqual(
      publicData.plans.map((p) => [p.id, p.monthlyCents, p.includedCredits]),
      [
        ["starter", 2000, 300],
        ["growth", 10000, 1500],
        ["scale", null, null],
      ],
    );
    assert.deepEqual(
      publicData.rates.map((r) => [r.provider, r.credits]),
      [
        ["gemini", 1],
        ["openai", 1],
        ["anthropic", 2],
      ],
    );
    assert.ok(!JSON.stringify(publicData).includes("stripe"));
    await assert.rejects(
      transaction((db) => billingSettings(db, member)),
      isStatus(403),
    );
    await assert.rejects(
      transaction((db) => updateBillingSettings(db, owner, {})),
      isStatus(403),
    );
    const original = await transaction((db) => billingSettings(db, admin));
    assert.ok(
      original.readiness.stripeKey &&
        original.readiness.stripeWebhook &&
        original.readiness.modelKeys.gemini,
    );
    assert.equal(original.readiness.modelKeys.anthropic, false);
    assert.ok(!JSON.stringify(original).includes("fixture_private"));
    assert.ok(
      !JSON.stringify(original).includes("fixture-gemini-server-private"),
    );
    const starter = original.plans.find((p) => p.id === "starter")!;
    const { revision, ...plan } = starter;
    const edit = {
      ...plan,
      action: "plan",
      expected: revision,
      label: "Starter Plus",
      monthlyCents: 2375,
      includedCredits: 440,
      stripePriceId: "price_starter_test",
    };
    const updated = await transaction((db) =>
      updateBillingSettings(db, admin, edit),
    );
    assert.equal(
      updated.plans.find((p) => p.id === starter.id)?.monthlyCents,
      2375,
    );
    await assert.rejects(
      transaction((db) => updateBillingSettings(db, admin, edit)),
      isStatus(409),
    );
    const growth = original.plans.find((p) => p.id === "growth")!;
    const { revision: growthRevision, ...growthFields } = growth;
    await assert.rejects(
      transaction((db) =>
        updateBillingSettings(db, admin, {
          ...growthFields,
          action: "plan",
          expected: growthRevision,
          stripePriceId: edit.stripePriceId,
        }),
      ),
      isStatus(409),
    );
    await transaction((db) =>
      updateBillingSettings(db, admin, {
        ...growthFields,
        action: "plan",
        expected: growthRevision,
        enabled: false,
      }),
    );
    const scale = original.plans.find((p) => p.id === "scale")!;
    const { revision: scaleRevision, ...scaleFields } = scale;
    await assert.rejects(
      transaction((db) =>
        updateBillingSettings(db, admin, {
          ...scaleFields,
          action: "plan",
          expected: scaleRevision,
          monthlyCents: 500,
        }),
      ),
      isStatus(400),
    );
    const now = await transaction(publicPricing, true);
    assert.equal(now.plans.length, 2);
    assert.equal(now.plans[0].label, "Starter Plus");
    assert.ok(!JSON.stringify(now).includes(edit.stripePriceId));
    await pool().query(
      `INSERT INTO cloud_stripe_checkouts(id,brain,actor,plan,label,stripe_price,monthly_cents,allowance,return_url)
      VALUES('fixture-checkout',$1,$2,'starter','Original offer','price_original',2000,300,'http://127.0.0.1:4127/workspace/studio/billing')`,
      [other, actorForUser(member.id)],
    );
    const existingCheckout = await transaction(
      (db) => ownerBilling(db, other, member),
      true,
    );
    assert.equal(existingCheckout.pending, "starter");
    assert.deepEqual(
      existingCheckout.plans.find((p) => p.id === "starter"),
      {
        id: "starter",
        label: "Original offer",
        monthlyCents: 2000,
        includedCredits: 300,
        canCheckout: true,
      },
    );
    const choices = original.models.map((m) => ({
      provider: m.provider,
      model: m.provider + "-fixture",
      credits: m.provider === "gemini" ? 3 : m.credits,
    }));
    const select = {
      action: "models",
      expected: original.modelsRevision,
      active: "gemini",
      models: choices,
    };
    await assert.rejects(
      transaction((db) =>
        updateBillingSettings(db, admin, { ...select, active: "anthropic" }),
      ),
      isStatus(422),
    );
    await assert.rejects(
      transaction((db) =>
        updateBillingSettings(db, admin, {
          ...select,
          models: choices.map((m) => ({ ...m, model: "https://example.test" })),
        }),
      ),
      isStatus(400),
    );
    await assert.rejects(
      transaction((db) =>
        updateBillingSettings(db, admin, {
          ...select,
          models: choices.map((m) => ({ ...m, credits: 0 })),
        }),
      ),
      isStatus(400),
    );
    const selected = await transaction((db) =>
      updateBillingSettings(db, admin, select),
    );
    assert.deepEqual(
      selected.models.filter((m) => m.active).map((m) => m.provider),
      ["gemini"],
    );
    await assert.rejects(
      transaction((db) => updateBillingSettings(db, admin, select)),
      isStatus(409),
    );
    const audited = await pool().query(
      "SELECT operation,target FROM site_audit WHERE actor=$1 ORDER BY seq",
      [admin.id],
    );
    assert.deepEqual(
      audited.rows.map((r) => r.operation),
      ["update billing plan", "update billing plan", "update billing models"],
    );
    assert.equal(JSON.parse(audited.rows[0].target).before.monthlyCents, 2000);
    assert.equal(JSON.parse(audited.rows[0].target).after.monthlyCents, 2375);
    const state = await transaction(
      (db) => ownerBilling(db, brain, owner),
      true,
    );
    assert.equal(state.trialUsed, true);
    assert.equal(state.subscription?.allowance, 300);
    assert.equal(state.subscription?.spent, 7);
    assert.equal(state.usage.length, 1);
    assert.equal(state.usage[0].model, "model-market");
    assert.equal(state.usage[0].inputTokens, 34);
    assert.ok(
      !JSON.stringify(state).includes("model-studio") &&
        !JSON.stringify(state).includes("do-not-publish") &&
        !JSON.stringify(state).includes("internal-provider-reference") &&
        !JSON.stringify(state).includes("sub_private"),
    );
    await assert.rejects(
      transaction((db) => ownerBilling(db, brain, member), true),
      isStatus(404),
    );
    await assert.rejects(
      transaction((db) => ownerBilling(db, other, owner), true),
      isStatus(404),
    );
    await assert.rejects(
      transaction((db) => ownerBilling(db, brain, admin), true),
      isStatus(404),
    );
    await pool().query("INSERT INTO site_workspace_status VALUES($1,true)", [
      brain,
    ]);
    await assert.rejects(
      transaction((db) => ownerBilling(db, brain, owner), true),
      isStatus(404),
    );
    const adminApi = await import("../app/api/billing/settings/route");
    const usageApi = await import("../app/api/billing/usage/route");
    assert.equal(
      (
        await adminApi.GET(
          new Request("http://127.0.0.1:4127/api/billing/settings"),
        )
      ).status,
      401,
    );
    assert.equal(
      (
        await adminApi.POST(
          new Request("http://127.0.0.1:4127/api/billing/settings", {
            method: "POST",
            headers: { Origin: "https://elsewhere.example" },
            body: "{}",
          }),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await usageApi.GET(
          new Request("http://127.0.0.1:4127/api/billing/usage?brain=market"),
        )
      ).status,
      401,
    );
    console.log(
      "PASS fresh PostgreSQL billing settings, plan edits and conflicts, contact-only Scale, model validation, audit, public projection, owner-only ledger, suspended access and HTTP guards.",
    );
  } finally {
    if (created) {
      await pool().end();
      await root.query("DROP DATABASE " + id);
    }
    await root.end();
  }
}
main().catch((e) => {
  console.error(
    e instanceof Error ? e.message : "Billing verification failed.",
  );
  process.exitCode = 1;
});
