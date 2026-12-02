import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { HttpError } from "@/server/common";
import { transaction } from "@/server/db";
import { currentUser } from "@/server/site-access";
import { workspaceTeam } from "@/server/teams";
import { SettingsHeader } from "@/ui/company-settings";
import { WorkspaceTeam } from "@/ui/workspace-team";
import "@/ui/settings.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workspace team · UPBI" };

export default async function TeamPage({
  params,
}: {
  params: Promise<{ brain: string }>;
}) {
  const { brain } = await params;
  const user = await currentUser(await headers());
  if (!user)
    redirect(
      "/sign-in?returnTo=" +
        encodeURIComponent("/workspace/" + encodeURIComponent(brain) + "/team"),
    );
  const team = await transaction(
    (db) => workspaceTeam(db, brain, user),
    true,
  ).catch((error: unknown) => {
    if (
      error instanceof HttpError &&
      (error.status === 404 || error.status === 403)
    )
      notFound();
    throw error;
  });
  return (
    <div className="settings-app">
      <SettingsHeader location={team.name} email={user.email} />
      <WorkspaceTeam brain={brain} initial={team} />
    </div>
  );
}
