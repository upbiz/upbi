import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { actorForUser } from "@/server/auth/settings";
import { HttpError } from "@/server/common";
import { sourceSettings, sourcesPath } from "@/server/connections/oauth";
import { listImportSchedules } from "@/server/connections/schedules";
import { transaction } from "@/server/db";
import { currentUser, requireOwner } from "@/server/site-access";
import { snapshot } from "@/server/website/store";
import { SettingsHeader } from "@/ui/company-settings";
import { SourceConnections } from "@/ui/source-connections";
import { WebsiteSourceSettings } from "@/ui/website-sources";
import "@/ui/settings.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sources · UPBI" };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ brain: string }>;
  searchParams: Promise<{ tab?: string; connection?: string }>;
}) {
  const { brain } = await params;
  const { tab, connection } = await searchParams;
  const connecting =
    tab === "connections" || connection === "success" || connection === "error";
  const path = sourcesPath(brain);
  const connections = path + "?tab=connections";
  const graph =
    "/?" + new URLSearchParams({ company: brain, panel: "sources" });
  const user = await currentUser(new Headers(await headers()));
  if (!user)
    redirect(
      "/sign-in?returnTo=" +
        encodeURIComponent(connecting ? connections : path),
    );
  const actor = actorForUser(user.id);
  const result = await transaction(async (db) => {
    if (!connecting) {
      await requireOwner(db, brain, actor);
      const website = await snapshot(db, brain, actor);
      return { name: website.name, website };
    }
    const sources = await sourceSettings(db, brain, actor);
    const { rows } = await db.query<{ name: string }>(
      "SELECT name FROM brains WHERE id=$1",
      [brain],
    );
    const pending = (
      await db.query<{ id: string; label: string }>(
        `SELECT w.id,w.label FROM website_records w JOIN website_findings f ON f.brain=w.brain AND f.record_id=w.id
       JOIN sources s ON s.brain=f.brain AND s.id=f.source_id AND s.active
       WHERE w.brain=$1 AND f.status='pending' AND f.connector_base_revision IS NOT NULL
       GROUP BY w.id,w.label ORDER BY max(f.observed_at) DESC,w.id`,
        [brain],
      )
    ).rows;
    const targets = (
      await db.query<{
        id: string;
        label: string;
        kind: "Offering" | "Location";
      }>(
        `SELECT w.id,w.label,w.kind FROM website_records w JOIN knowledge k USING(brain,id)
       WHERE w.brain=$1 AND w.kind IN ('Offering','Location') AND k.approved ORDER BY w.kind,w.label,w.id`,
        [brain],
      )
    ).rows;
    const schedules = await listImportSchedules(db, brain, actor);
    return {
      sources,
      name: rows[0].name,
      pending,
      targets,
      schedules,
    };
  }, true).catch((error: unknown) => {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  });
  return (
    <div className="settings-app">
      <SettingsHeader location={result.name} email={user.email} />
      <main className="settings-index source-settings">
        <nav aria-label="Breadcrumb" className="sources-breadcrumb">
          <Link href={graph}>Knowledge graph</Link>
          <span aria-hidden>/</span>
          <span aria-current="page">Sources</span>
        </nav>
        <h1>Sources</h1>
        <nav aria-label="Source views" className="source-tabs">
          <Link href={path} aria-current={connecting ? undefined : "page"}>
            Website
          </Link>
          <Link
            href={connections}
            aria-current={connecting ? "page" : undefined}
          >
            Connections
          </Link>
        </nav>
        {result.website ? (
          <WebsiteSourceSettings key={brain} initial={result.website} />
        ) : (
          <SourceConnections
            brain={brain}
            initial={result.sources}
            pending={result.pending}
            targets={result.targets}
            schedules={result.schedules}
            returned={connection}
          />
        )}
      </main>
    </div>
  );
}
