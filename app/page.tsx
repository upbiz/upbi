import { cookies } from "next/headers";
import { transaction } from "@/server/db";
import { owner } from "@/server/permissions";
import { workspace } from "@/server/workspace";
import { HttpError } from "@/server/common";
import { BrainView } from "@/ui/brain";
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
  searchParams: Promise<{ fresh?: string; business?: string }>;
}) {
  const token = (await cookies()).get("upbi_owner")?.value;
  if (token && (await searchParams).fresh !== "1") {
    try {
      const data = await transaction(
        async (db) => workspace(db, await owner(db, token)),
        true,
      );
      return <BrainView initial={data} />;
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 401) throw e;
    }
  }
  const juniper = (await searchParams).business === "juniper";
  return (
    <main className="welcome">
      <div className="welcome-brand wordmark">upbi.dev</div>
      <section className="welcome-card">
        <div className="eyebrow">
          <CubeIcon /> Local walkthrough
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
          {juniper ? "Office Breakfast Box" : "Team Coffee Break"}{" "}
          <span>·</span> {juniper ? "Oak Street Bakery" : "Market Kitchen"}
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
              May propose a new{" "}
              {juniper ? "Oak Street Bakery" : "Market Kitchen"} minimum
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
    </main>
  );
}
