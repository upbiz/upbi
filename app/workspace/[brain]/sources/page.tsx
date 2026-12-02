import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { actorForUser } from "@/server/auth/settings";
import { HttpError } from "@/server/common";
import { sourceSettings, sourcesPath } from "@/server/connections/oauth";
import { listImportSchedules } from "@/server/connections/schedules";
import { transaction } from "@/server/db";
import { currentUser } from "@/server/site-access";
import { SettingsHeader } from "@/ui/company-settings";
import { SourceConnections } from "@/ui/source-connections";
import "@/ui/settings.css";
import {
  assistantProviders,
  type AssistantProvider,
} from "@/server/connections/catalog";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connections · UPBI" };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ brain: string }>;
  searchParams: Promise<{ connection?: string }>;
}) {
  const { brain } = await params;
  const user = await currentUser(new Headers(await headers()));
  if (!user)
    redirect("/sign-in?returnTo=" + encodeURIComponent(sourcesPath(brain)));
  const { sources, name, pending, targets, schedules, assistants } =
    await transaction(async (db) => {
      const sources = await sourceSettings(db, brain, actorForUser(user.id));
      const { rows } = await db.query<{ name: string }>(
        "SELECT name FROM brains WHERE id=$1",
        [brain],
      );
      const pending = (
        await db.query<{ id: string; label: string }>(
          `SELECT w.id,w.label FROM website_records w JOIN website_findings f ON f.brain=w.brain AND f.record_id=w.id
       JOIN sources s ON s.brain=f.brain AND s.id=f.source_id AND s.active
       WHERE w.brain=$1 AND f.status='pending' AND f.connector_base_revision IS NOT NULL ORDER BY f.observed_at DESC,w.id`,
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
      const schedules = await listImportSchedules(
        db,
        brain,
        actorForUser(user.id),
      );
      const assistants = (
        await db.query<{ name: AssistantProvider; grants: number }>(
          `SELECT c.name, count(*)::int AS grants FROM assistant_consents g JOIN "oauthClient" c ON c."clientId"=g.client_id
         WHERE g.brain=$1 AND g.revoked_at IS NULL AND g.expires_at>now() AND c.name=ANY($2::text[]) AND g.user_id=$3
         GROUP BY c.name ORDER BY c.name`,
          [brain, assistantProviders, user.id],
        )
      ).rows;
      return {
        sources,
        name: rows[0].name,
        pending,
        targets,
        schedules,
        assistants,
      };
    }, true).catch((error: unknown) => {
      if (error instanceof HttpError && error.status === 404) notFound();
      throw error;
    });
  const { connection } = await searchParams;
  return (
    <div className="settings-app">
      <SettingsHeader location={name} email={user.email} />
      <SourceConnections
        brain={brain}
        initial={sources}
        pending={pending}
        targets={targets}
        schedules={schedules}
        assistants={assistants}
        returned={connection}
      />
    </div>
  );
}
