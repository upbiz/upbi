import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { transaction } from "@/server/db";
import { HttpError } from "@/server/common";
import { currentUser } from "@/server/site-access";
import { listDemoEdits } from "@/server/demo-content";
import { SettingsHeader } from "@/ui/company-settings";
import { DemoEditor } from "@/ui/demo-editor";
import "@/ui/settings.css";
import "./demos.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Demo workspaces · UPBI" };
export default async function Page() {
  const user = await currentUser(await headers());
  if (!user) redirect("/sign-in?returnTo=%2Fadmin%2Fdemos");
  const items = await transaction((db) => listDemoEdits(db, user)).catch(
    (error) => {
      if (error instanceof HttpError && error.status === 403) notFound();
      throw error;
    },
  );
  return (
    <div className="settings-app">
      <SettingsHeader location="Site administration" email={user.email} admin />
      <DemoEditor initial={items} />
    </div>
  );
}
