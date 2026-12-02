"use client";
import { useState, type FormEvent } from "react";
import { ChevronLeftIcon } from "@radix-ui/react-icons";
import type {
  AdminPlan,
  BillingSettingsState,
} from "@/server/billing/settings";
import { providerNames } from "./billing-format";

type Save = (body: Record<string, unknown>) => Promise<void>;
function PlanForm({
  plan: p,
  busy,
  save,
}: {
  plan: AdminPlan & { revision: string };
  busy: boolean;
  save: Save;
}) {
  const fixed = p.id !== "scale";
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const raw = String(form.get("dollars") ?? "");
    const [d, c = ""] = raw.split(".");
    void save({
      action: "plan",
      expected: p.revision,
      id: p.id,
      label: String(form.get("label")),
      monthlyCents: fixed ? Number(d) * 100 + Number(c.padEnd(2, "0")) : null,
      includedCredits: fixed ? Number(form.get("credits")) : null,
      stripePriceId: fixed
        ? String(form.get("price") ?? "").trim() || null
        : null,
      enabled: form.has("enabled"),
    });
  }
  return (
    <form className="bill-edit" onSubmit={submit}>
      <div className="bill-section-heading">
        <h3>{p.label}</h3>
        <code>{p.id}</code>
      </div>
      <div className="bill-fields">
        <label>
          Plan name
          <input name="label" defaultValue={p.label} maxLength={60} required />
        </label>
        {fixed ? (
          <>
            <label>
              Monthly price (USD)
              <input
                inputMode="decimal"
                name="dollars"
                pattern="[0-9]{1,6}([.][0-9]{1,2})?"
                maxLength={9}
                defaultValue={((p.monthlyCents ?? 0) / 100).toFixed(2)}
                required
              />
            </label>
            <label>
              Monthly credits
              <input
                type="number"
                name="credits"
                min={1}
                max={2147483647}
                defaultValue={p.includedCredits ?? 1}
                required
              />
            </label>
            <label className="bill-wide">
              Stripe test Price ID
              <input
                type="text"
                name="price"
                placeholder="price_…"
                maxLength={126}
                pattern="price_[a-zA-Z0-9_]+"
                defaultValue={p.stripePriceId ?? ""}
                spellCheck={false}
              />
            </label>
          </>
        ) : (
          <p className="bill-field-help">
            Contact sales for a custom allowance. Enquiries go to
            support@upbi.dev.
          </p>
        )}
      </div>
      <div className="bill-actions">
        <label className="bill-check">
          <input name="enabled" type="checkbox" defaultChecked={p.enabled} />
          Show plan
        </label>
        <button className="set-button" disabled={busy}>
          Save {p.label}
        </button>
      </div>
    </form>
  );
}
function ModelsForm({
  s,
  busy,
  save,
}: {
  s: BillingSettingsState;
  busy: boolean;
  save: Save;
}) {
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void save({
      action: "models",
      expected: s.modelsRevision,
      active: f.get("active") || null,
      models: s.models.map((m) => ({
        provider: m.provider,
        model: String(f.get("model-" + m.provider) ?? ""),
        credits: Number(f.get("cost-" + m.provider)),
      })),
    });
  }
  return (
    <form className="bill-edit" onSubmit={submit}>
      <label className="bill-selector">
        AI extraction provider
        <select
          name="active"
          defaultValue={s.models.find((m) => m.active)?.provider ?? ""}
        >
          <option value="">Off</option>
          {s.models.map((m) => (
            <option
              value={m.provider}
              key={m.provider}
              disabled={!s.readiness.modelKeys[m.provider]}
            >
              {providerNames[m.provider]}
              {s.readiness.modelKeys[m.provider] ? "" : " · key missing"}
            </option>
          ))}
        </select>
      </label>
      <div className="bill-models">
        {s.models.map((m) => (
          <fieldset key={m.provider}>
            <legend>{providerNames[m.provider]}</legend>
            <p className="bill-key-state">
              {s.readiness.modelKeys[m.provider]
                ? "Server key configured"
                : "Server key missing"}
            </p>
            <label>
              Provider model ID
              <input
                name={"model-" + m.provider}
                defaultValue={m.model}
                maxLength={101}
                spellCheck={false}
              />
            </label>
            <label>
              Credits per AI page
              <input
                type="number"
                name={"cost-" + m.provider}
                min={1}
                max={100}
                defaultValue={m.credits}
                required
              />
            </label>
          </fieldset>
        ))}
      </div>
      <button className="set-button" disabled={busy}>
        Save model settings
      </button>
    </form>
  );
}

export function BillingAdmin({ initial }: { initial: BillingSettingsState }) {
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  async function request(body?: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/billing/settings", {
        method: body ? "POST" : "GET",
        cache: "no-store",
        ...(body
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.error?.message ?? "Could not load billing settings.",
        );
      setS(data);
      setNotice(
        body ? "Billing settings saved." : "Billing settings refreshed.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="bill-shell">
      <a className="bill-back" href="/admin">
        <ChevronLeftIcon />
        Site administration
      </a>
      <div className="bill-title">
        <h1>Billing configuration</h1>
        <button
          className="set-button"
          onClick={() => void request()}
          disabled={busy}
        >
          Reload
        </button>
      </div>
      {error && (
        <p className="bill-notice" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="bill-notice" role="status">
          {notice}
        </p>
      )}
      <section className="bill-block">
        <div className="bill-section-heading">
          <h2>Checkout environment</h2>
          <span className="bill-label">Stripe test mode</span>
        </div>
        <dl className="bill-rates">
          {[
            ["Cloud credit metering", s.readiness.cloud],
            ["Application origin", s.readiness.origin],
            ["Stripe test key", s.readiness.stripeKey],
            ["Stripe test webhook", s.readiness.stripeWebhook],
          ].map(([label, ready]) => (
            <div key={String(label)}>
              <dt>{label}</dt>
              <dd>{ready ? "Configured" : "Unconfigured"}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="bill-block">
        <div className="bill-section-heading">
          <h2>Subscription plans</h2>
          <a href="/pricing">Public pricing</a>
        </div>
        <p className="bill-subtitle">
          Checkout validates the monthly USD test price against Stripe. Existing
          billing periods retain their allowance.
        </p>
        {s.plans.map((p) => (
          <PlanForm
            key={p.id + p.revision}
            plan={p}
            busy={busy}
            save={request}
          />
        ))}
      </section>
      <section className="bill-block">
        <h2>Extraction models</h2>
        <ModelsForm key={s.modelsRevision} s={s} busy={busy} save={request} />
      </section>
      <div className="bill-bottom">
        <a href="/admin#activity">Site audit</a>
        <a href="mailto:support@upbi.dev">support@upbi.dev</a>
      </div>
    </main>
  );
}
