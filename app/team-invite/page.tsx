import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { HttpError } from "@/server/common";
import { transaction } from "@/server/db";
import { currentUser } from "@/server/site-access";
import { previewTeamInvitation } from "@/server/teams";
import { websiteRoleLabel } from "@/server/website/types";
import { SettingsHeader } from "@/ui/company-settings";
import "@/ui/settings.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Workspace invitation · UPBI",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function TeamInvitation({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  const user = await currentUser(await headers());
  if (!user)
    redirect(
      "/sign-in?returnTo=" +
        encodeURIComponent(
          "/team-invite?code=" + encodeURIComponent(code ?? ""),
        ),
    );
  const invite = await transaction(
    (db) => previewTeamInvitation(db, user, code),
    true,
  ).catch((error: unknown) => {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  });
  return (
    <div className="settings-app">
      <SettingsHeader location="Workspace invitation" email={user.email} />
      <main className="settings-index">
        {invite ? (
          <>
            <div className="settings-titlebar">
              <div>
                <p className="settings-kicker">Workspace invitation</p>
                <h1>Join {invite.name}</h1>
              </div>
            </div>
            <section className="set-section set-form">
              <h2>{websiteRoleLabel[invite.role]} access</h2>
              <p>
                {invite.role === "editor"
                  ? "Read approved company knowledge and suggest sourced changes for the owner to review."
                  : "Read approved company knowledge."}
              </p>
              <form
                action={"/team-invite/accept/" + encodeURIComponent(code!)}
                method="post"
              >
                <button className="set-button primary">
                  Accept invitation
                </button>
              </form>
            </section>
          </>
        ) : (
          <>
            <h1>Invitation unavailable</h1>
            <p>
              Open a current invitation using the verified email address it was
              issued to.
            </p>
          </>
        )}
        <nav className="set-footer-links" aria-label="Account links">
          <a href="/workspace">My workspaces</a>
        </nav>
      </main>
    </div>
  );
}
