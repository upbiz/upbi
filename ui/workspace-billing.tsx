"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeftIcon, ReloadIcon } from "@radix-ui/react-icons";
import type { OwnerBillingState } from "@/server/billing/settings";
import { billingDate, count, money, providerNames } from "./billing-format";

export function WorkspaceBilling({
  brain,
  initial: s,
  returned,
}: {
  brain: string;
  initial: OwnerBillingState;
  returned: "success" | "canceled" | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const sub = s.subscription;
  async function open(path: "checkout" | "portal", plan?: string) {
    setBusy(plan ?? path);
    setError("");
    try {
      const response = await fetch("/api/billing/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brain, ...(plan ? { plan } : {}) }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.error?.message ?? "Billing could not open. Try again.",
        );
      const url = new URL(data.url);
      if (
        url.protocol !== "https:" ||
        url.hostname !==
          (path === "checkout" ? "checkout.stripe.com" : "billing.stripe.com")
      )
        throw new Error("Invalid billing destination.");
      window.location.assign(url.href);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Billing could not open.");
      setBusy("");
    }
  }
  return (
    <main className="bill-shell">
      <a className="bill-back" href={"/workspace/" + encodeURIComponent(brain)}>
        <ChevronLeftIcon />
        Workspace settings
      </a>
      <div className="bill-title">
        <h1>Billing and usage</h1>
        <button
          className="set-icon-button"
          aria-label="Refresh billing"
          title="Refresh billing"
          onClick={() => router.refresh()}
        >
          <ReloadIcon />
        </button>
      </div>
      {error && (
        <p className="bill-notice" role="alert">
          {error}
        </p>
      )}
      {returned && (
        <p className="bill-notice" role="status">
          {returned === "canceled"
            ? "Test checkout canceled."
            : sub
              ? "Your test subscription is active."
              : "Checkout returned. Your balance updates after Stripe confirms the test invoice."}
        </p>
      )}
      {!s.cloud ? (
        <section className="bill-block">
          <h2>Self-hosted workspace</h2>
          <p>
            UPBI runs on your infrastructure. Your installation does not use
            UPBI Cloud credits.
          </p>
          <a className="set-button" href="https://upbi.dev/pricing">
            Cloud pricing
          </a>
        </section>
      ) : (
        <>
          <section
            className="bill-banner"
            aria-label="Current plan and balance"
          >
            <div>
              <p className="settings-kicker">
                {sub
                  ? sub.plan
                  : s.linked
                    ? "Pending invoice"
                    : "Free workspace"}
              </p>
              <h2>
                {sub ? (
                  <>
                    <strong>{count(sub.allowance - sub.spent)}</strong> credits
                    available
                  </>
                ) : s.linked ? (
                  "Awaiting the test invoice"
                ) : s.trialUsed ? (
                  "First scan used"
                ) : (
                  "Your first scan is free"
                )}
              </h2>
              <p>
                {sub
                  ? `${count(sub.spent)} of ${count(sub.allowance)} credits used · Period ends ${billingDate(sub.ends)}.`
                  : s.trialUsed
                    ? "Your graph remains available. A plan supplies credits for the next scan."
                    : "Scan up to 20 public pages and keep the company graph."}
              </p>
            </div>
            {s.portal && (
              <button
                className="set-button"
                disabled={!!busy}
                onClick={() => void open("portal")}
              >
                {busy === "portal" ? "Opening…" : "Manage test subscription"}
              </button>
            )}
          </section>
          {!sub && !s.linked && (
            <section className="bill-block">
              <div className="bill-section-heading">
                <h2>Cloud plans</h2>
                <span className="bill-label">Test checkout</span>
              </div>
              <div className="bill-plan-grid">
                {s.plans.map((p) => (
                  <article key={p.id} className="bill-plan">
                    <h3>{p.label}</h3>
                    <p className="bill-amount">
                      {p.monthlyCents === null
                        ? "Custom"
                        : money(p.monthlyCents)}
                      {p.monthlyCents !== null && <small> / month</small>}
                    </p>
                    <p>
                      {p.includedCredits !== null
                        ? `${count(p.includedCredits)} credits per month`
                        : "Custom credit allowance"}
                    </p>
                    {p.monthlyCents === null ? (
                      <a
                        className="set-button"
                        href="mailto:support@upbi.dev?subject=UPBI%20Scale"
                      >
                        Contact sales
                      </a>
                    ) : p.canCheckout ? (
                      <button
                        className="set-button primary"
                        disabled={!!busy}
                        onClick={() => void open("checkout", p.id)}
                      >
                        {busy === p.id
                          ? "Opening…"
                          : s.pending === p.id
                            ? "Continue test checkout"
                            : "Start test checkout"}
                      </button>
                    ) : (
                      <span className="bill-unavailable">
                        {s.pending && s.pending !== p.id
                          ? "Another checkout is open"
                          : "Test checkout unavailable"}
                      </span>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}
          <section className="bill-block">
            <div className="bill-section-heading">
              <h2>Credit rates</h2>
            </div>
            <dl className="bill-rates">
              <div>
                <dt>Additional website scan</dt>
                <dd>1 credit per scan</dd>
              </div>
              {s.rates.map((r) => (
                <div key={r.provider}>
                  <dt>
                    {providerNames[r.provider]} extraction{" "}
                    {s.model === r.provider && (
                      <span className="bill-label">Selected</span>
                    )}
                  </dt>
                  <dd>
                    {r.credits} {r.credits === 1 ? "credit" : "credits"} per AI
                    page
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="bill-block">
            <div className="bill-section-heading">
              <h2>Recent usage</h2>
              <small>Latest 30 entries</small>
            </div>
            {s.usage.length ? (
              <div className="bill-table-frame">
                <table className="bill-table">
                  <thead>
                    <tr>
                      <th>Activity</th>
                      <th>Date</th>
                      <th>Status</th>
                      <th>Tokens</th>
                      <th>Credits</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.usage.map((u, i) => (
                      <tr key={u.at + i}>
                        <td>
                          <b>{u.operation}</b>
                          <small>
                            {[
                              u.provider && providerNames[u.provider],
                              u.model,
                              u.page,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </td>
                        <td>{billingDate(u.at, true)}</td>
                        <td>
                          {
                            {
                              complete: "Complete",
                              reserved: "In progress",
                              failed: "Failed",
                            }[u.state]
                          }
                        </td>
                        <td>
                          {u.inputTokens !== null && u.outputTokens !== null
                            ? `${count(u.inputTokens)} in · ${count(u.outputTokens)} out`
                            : "—"}
                        </td>
                        <td>{count(u.credits)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="bill-empty">
                Scan and AI extraction activity will appear here.
              </p>
            )}
          </section>
        </>
      )}
      <div className="bill-bottom">
        <a href="/pricing">Pricing</a>
        <a href="mailto:support@upbi.dev">support@upbi.dev</a>
      </div>
    </main>
  );
}
