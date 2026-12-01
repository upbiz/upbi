import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { transaction } from "@/server/db";
import { hash, HttpError } from "@/server/common";
import { workspace } from "@/server/workspace";
import { owner } from "@/server/permissions";
import { snapshot } from "@/server/website/store";
import { BrainView } from "@/ui/brain";
import { WebsiteView } from "@/ui/website";
import {
  CubeIcon,
  PersonIcon,
  MixerHorizontalIcon,
  ArrowRightIcon,
  LockClosedIcon,
} from "@radix-ui/react-icons";
export const dynamic = "force-dynamic";
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{
    company?: string;
    new?: string;
    fresh?: string;
    business?: string;
  }>;
}) {
  const q = await searchParams,
    jar = await cookies(),
    actor = jar.get("upbi_actor")?.value;
  const id = q.company ?? jar.get("upbi_company")?.value,
    seed = jar.get("upbi_owner")?.value;
  if (q.fresh === "1")
    return (
      <WebsiteView
        sampleConsent={<Examples juniper={q.business === "juniper"} />}
      />
    );
  if (id && actor) {
    try {
      const b = await transaction((db) => snapshot(db, id, hash(actor)), true);
      return <WebsiteView initial={b} openNew={q.new === "1"} />;
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 404) throw e;
      if (q.company) notFound();
    }
  } else if (q.company) notFound();
  if (seed && q.new !== "1") {
    try {
      const data = await transaction(async (db) => {
        const brain = await owner(db, seed);
        const companies = actor
          ? (
              await db.query(
                "SELECT b.id,CASE WHEN m.role='owner' THEN b.name ELSE coalesce(w.site_key,b.name) END AS name FROM website_members m JOIN website_brains w ON m.brain=w.brain JOIN brains b ON b.id=w.brain WHERE m.actor=$1 AND b.issuer=$2 ORDER BY m.joined_at DESC LIMIT 40",
                [hash(actor), brain.issuer],
              )
            ).rows
          : [];
        return { initial: await workspace(db, brain), companies };
      }, true);
      return <BrainView {...data} />;
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 401) throw e;
    }
  }
  return <WebsiteView openNew />;
}
function Examples({ juniper }: { juniper: boolean }) {
  return (
    <section className="welcome-card">
      <div className="eyebrow">
        <CubeIcon /> Example workspace
      </div>
      <nav className="business-switch" aria-label="Demo business">
        <a aria-current={!juniper ? "page" : undefined} href="/?fresh=1">
          Daybreak
        </a>
        <a
          aria-current={juniper ? "page" : undefined}
          href="/?fresh=1&business=juniper"
        >
          Juniper
        </a>
      </nav>
      <h1>{juniper ? "Juniper Bakeshop" : "Daybreak Coffee"}</h1>
      <p className="welcome-sub">
        {juniper ? "Office Breakfast Box" : "Team Coffee Break"} <span>·</span>{" "}
        {juniper ? "Oak Street Bakery" : "Market Kitchen"}
      </p>
      <h2>Authorize apps</h2>
      <div className="permit">
        <MixerHorizontalIcon />
        <div>
          <strong>Promotions</strong>
          <p>
            Offering, locations, order eligibility, audience and approved copy
          </p>
          <small>
            May propose a new {juniper ? "Oak Street Bakery" : "Market Kitchen"}{" "}
            minimum
          </small>
        </div>
        <span className="tag">Read &amp; propose</span>
      </div>
      <div className="permit">
        <PersonIcon />
        <div>
          <strong>Support</strong>
          <p>Offering, locations, order eligibility and pickup instruction</p>
        </div>
        <span className="tag">Read only</span>
      </div>
      <div className="consent-foot">
        <span>
          <LockClosedIcon /> Private workspace · 14-day grants
        </span>
        <form
          action={juniper ? "/demo/start?business=juniper" : "/demo/start"}
          method="post"
        >
          <button className="primary">
            Authorize both apps <ArrowRightIcon />
          </button>
        </form>
      </div>
    </section>
  );
}
