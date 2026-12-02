import Script from "next/script";
import { transaction } from "@/server/db";
import { publicPricing } from "@/server/billing/settings";
import { count, money, providerNames } from "@/ui/billing-format";
import "./pricing.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Pricing · UPBI",
  description:
    "Compare UPBI Cloud plans, scan credits, and the free self-hosted company brain.",
};
const signup = "/sign-in?returnTo=%2Fworkspace";
export default async function Pricing() {
  const pricing = process.env.DATABASE_URL
    ? await transaction(publicPricing, true)
    : null;
  return (
    <div className="price-page">
      <link rel="stylesheet" href="/site/site.css" />
      <Script type="module" src="/site/site.js" strategy="afterInteractive" />
      <a className="skip" href="#pricing-content">
        Skip to content
      </a>
      <header className="topbar">
        <div className="wrap top-inner">
          <a className="brand" href="/welcome" aria-label="UPBI home">
            <img src="/site/brand.svg" width="32" height="32" alt="" />
            <span>UPBI</span>
          </a>
          <button
            className="nav-toggle"
            type="button"
            aria-controls="site-nav"
            aria-label="Open navigation"
            aria-expanded="false"
          >
            <svg className="icon" aria-hidden="true">
              <use href="/site/icons.svg#menu" />
            </svg>
          </button>
          <nav id="site-nav" className="main-nav" aria-label="Main navigation">
            <a href="/demo">Demo</a>
            <a href="/self-host">Self-host</a>
            <a href="/pricing" aria-current="page">
              Pricing
            </a>
            <a href="https://github.com/upbiz/upbi">
              <svg className="icon" aria-hidden="true">
                <use href="/site/icons.svg#github" />
              </svg>
              GitHub
            </a>
            <a className="button nav-signin" href="/sign-in">
              Sign in
            </a>
          </nav>
        </div>
      </header>
      <main className="wrap price-main" id="pricing-content">
        <header className="price-intro">
          <p className="price-eyebrow">UPBI Cloud</p>
          <h1>Pricing</h1>
          <p>
            Start with a free scan of up to 20 public pages. Your company graph
            stays readable after the scan.
          </p>
          <a
            className="button price-cta"
            href="/sign-in?returnTo=%2F%3Fnew%3D1"
          >
            Start a free scan
          </a>
        </header>
        <section className="price-tiers" aria-labelledby="plans">
          <div className="price-section">
            <h2 id="plans">Monthly plans</h2>
            <span>USD · Stripe test checkout</span>
          </div>
          {pricing ? (
            <div className="price-grid">
              {pricing.plans.map((p) => (
                <article
                  key={p.id}
                  className={
                    "price-tier" + (p.id === "growth" ? " price-growth" : "")
                  }
                >
                  <h3>{p.label}</h3>
                  <div className="price-number">
                    {p.monthlyCents === null ? "Custom" : money(p.monthlyCents)}
                    {p.monthlyCents !== null && <span> / month</span>}
                  </div>
                  <p>
                    {p.includedCredits === null ? (
                      "A credit allowance sized for your team."
                    ) : (
                      <>
                        <strong>{count(p.includedCredits)}</strong> workspace
                        credits each month.
                      </>
                    )}
                  </p>
                  <a
                    className="button price-secondary"
                    href={
                      p.id === "scale"
                        ? "mailto:support@upbi.dev?subject=UPBI%20Scale"
                        : signup
                    }
                  >
                    {p.id === "scale" ? "Contact sales" : "Open workspace"}
                  </a>
                </article>
              ))}
            </div>
          ) : (
            <p>
              See current plans on{" "}
              <a href="https://upbi.dev/pricing">UPBI Cloud</a>.
            </p>
          )}
        </section>
        {pricing && (
          <section className="price-meter" aria-labelledby="credits">
            <div>
              <p className="price-eyebrow">Usage</p>
              <h2 id="credits">How credits work</h2>
              <p>
                Each additional scan uses one credit. AI extraction adds a
                per-page charge for the selected model.
              </p>
            </div>
            <dl>
              <div>
                <dt>Additional website scan</dt>
                <dd>1 credit / scan</dd>
              </div>
              {pricing.rates.map((r) => (
                <div key={r.provider}>
                  <dt>{providerNames[r.provider]}</dt>
                  <dd>
                    {r.credits} {r.credits === 1 ? "credit" : "credits"} / AI
                    page
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <section className="price-host">
          <div>
            <p className="price-eyebrow">Open source</p>
            <h2>Self-host for free</h2>
            <p>
              Run UPBI on your own infrastructure with PostgreSQL. You manage
              your hosting and model provider costs.
            </p>
          </div>
          <a className="button price-secondary" href="/self-host">
            Self-hosting guide
          </a>
        </section>
      </main>
      <footer className="footer">
        <div className="wrap foot-row">
          <div className="foot-brand">
            <a className="brand" href="/welcome">
              <img src="/site/brand.svg" width="32" height="32" alt="" />
              UPBI
            </a>
            <span>Universal Protocol for Business Intelligence</span>
          </div>
          <nav aria-label="Footer">
            <a href="/demo">Demo</a>
            <a href="/self-host">Self-host</a>
            <a href="mailto:support@upbi.dev">Contact</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
