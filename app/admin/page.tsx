import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { transaction } from "@/server/db";
import { currentUser, adminRole } from "@/server/site-access";
import { SettingsHeader } from "@/ui/company-settings";
import { AdminConsole } from "@/ui/admin-console";
import "@/ui/settings.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Site administration · UPBI" };

export default async function Administration() {
  const user = await currentUser(new Headers(await headers()));
  if (!user) redirect("/sign-in?returnTo=%2Fadmin");
  if (!(await transaction((db) => adminRole(db, user)))) notFound();
  return (
    <div className="settings-app">
      <SettingsHeader location="Site administration" email={user.email} />
      <AdminConsole userId={user.id} />
    </div>
  );
}
