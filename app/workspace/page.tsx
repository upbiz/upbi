import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { actorForUser } from "@/server/auth";
import { hash } from "@/server/common";
import { transaction } from "@/server/db";
import { adminRole, currentUser } from "@/server/site-access";
import { SettingsHeader } from "@/ui/company-settings";
import { websiteRoleLabel, type WebsiteRole } from "@/server/website/types";
import {
  CubeIcon,
  GearIcon,
  PersonIcon,
  PlusIcon,
} from "@radix-ui/react-icons";
import "@/ui/settings.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workspaces · UPBI" };

export default async function Workspaces() {
  const user = await currentUser(new Headers(await headers()));
  if (!user) redirect("/sign-in?returnTo=%2Fworkspace");
  const legacy = (await cookies()).get("upbi_actor")?.value;
  const actor = actorForUser(user.id);
  const { companies, isAdmin, adoptCount } = await transaction(async (db) => {
    const companies = (
      await db.query<{
        id: string;
        name: string;
        role: WebsiteRole;
        domain: string | null;
      }>(
        `SELECT b.id, CASE WHEN m.role<>'contributor' THEN b.name ELSE coalesce(w.site_key,b.name) END AS name,
         m.role,w.site_key AS domain FROM website_members m
       JOIN brains b ON b.id=m.brain JOIN website_brains w ON w.brain=m.brain
       LEFT JOIN site_workspace_status s ON s.brain=m.brain
       WHERE m.actor=$1 AND s.suspended IS NOT TRUE ORDER BY name,b.id`,
        [actor],
      )
    ).rows;
    const adoptCount = legacy
      ? Number(
          (
            await db.query(
              `SELECT count(*) FROM website_members m WHERE m.actor=$1 AND
        NOT EXISTS(SELECT 1 FROM account_adoptions a WHERE a.legacy_actor=$1 AND a.user_id<>$2)`,
              [hash(legacy), user.id],
            )
          ).rows[0].count,
        )
      : 0;
    return { companies, isAdmin: await adminRole(db, user), adoptCount };
  });
  return (
    <div className="settings-app">
      <SettingsHeader
        location="Workspaces"
        email={user.email}
        admin={isAdmin}
      />
      <main className="settings-index">
        <div className="settings-titlebar">
          <div>
            <p className="settings-kicker">Your account</p>
            <h1>Workspaces</h1>
          </div>
          <a className="set-button primary" href="/?new=1">
            <PlusIcon /> New company
          </a>
        </div>
        {adoptCount > 0 && (
          <section className="set-callout">
            <div>
              <h2>Keep this browser’s work</h2>
              <p>
                {adoptCount}{" "}
                {adoptCount === 1 ? "workspace is" : "workspaces are"}{" "}
                associated with this browser. Link{" "}
                {adoptCount === 1 ? "it" : "them"} to your signed-in account.
              </p>
            </div>
            <form method="post" action="/account/adopt">
              <button className="set-button">Link to my account</button>
            </form>
          </section>
        )}
        <div className="set-list">
          {companies.map((company) => (
            <article className="set-row company-row" key={company.id}>
              <span className="set-row-icon">
                <CubeIcon />
              </span>
              <div className="set-row-title">
                <a href={"/?company=" + encodeURIComponent(company.id)}>
                  {company.name}
                </a>
                <small>
                  {company.domain || "Manual workspace"}{" "}
                  <span aria-hidden="true">·</span>{" "}
                  {websiteRoleLabel[company.role]}
                </small>
              </div>
              {company.role === "owner" && (
                <a
                  className="set-button compact"
                  aria-label={"Team for " + company.name}
                  href={
                    "/workspace/" + encodeURIComponent(company.id) + "/team"
                  }
                >
                  <PersonIcon /> Team
                </a>
              )}
              {company.role === "owner" && (
                <a
                  className="set-button compact"
                  aria-label={"Settings for " + company.name}
                  href={"/workspace/" + encodeURIComponent(company.id)}
                >
                  <GearIcon />
                  Settings
                </a>
              )}
            </article>
          ))}
          {!companies.length && (
            <p className="set-empty">
              Your company workspaces will appear here when you create one or
              link this browser’s work.
            </p>
          )}
        </div>
        <nav className="set-footer-links" aria-label="Account links">
          <a href="/consent/grants">App grants</a>
          <a href="/?fresh=1">Explore the demo</a>
          <a href="/docs/self-host">Self-hosting guide</a>
        </nav>
      </main>
    </div>
  );
}
