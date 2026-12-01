import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { actorForUser } from "@/server/auth";
import { HttpError } from "@/server/common";
import { transaction } from "@/server/db";
import { currentUser, requireOwner } from "@/server/site-access";
import { CompanySettings, SettingsHeader } from "@/ui/company-settings";
import "@/ui/settings.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workspace settings · UPBI" };

export default async function WorkspaceSettings({
  params,
}: {
  params: Promise<{ brain: string }>;
}) {
  const { brain } = await params;
  const user = await currentUser(new Headers(await headers()));
  if (!user)
    redirect(
      "/sign-in?returnTo=" +
        encodeURIComponent("/workspace/" + encodeURIComponent(brain)),
    );
  let name: string;
  try {
    name = await transaction(async (db) => {
      await requireOwner(db, brain, actorForUser(user.id));
      return (
        await db.query<{ name: string }>(
          "SELECT name FROM brains WHERE id=$1",
          [brain],
        )
      ).rows[0].name;
    }, true);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
  return (
    <div className="settings-app">
      <SettingsHeader location={name} email={user.email} />
      <CompanySettings brain={brain} name={name} />
    </div>
  );
}
