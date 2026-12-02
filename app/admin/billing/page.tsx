import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { transaction } from "@/server/db";
import { HttpError } from "@/server/common";
import { currentUser } from "@/server/site-access";
import { billingSettings } from "@/server/billing/settings";
import { SettingsHeader } from "@/ui/company-settings";
import { BillingAdmin } from "@/ui/billing-admin";
import "@/ui/settings.css";
import "@/ui/billing.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Billing configuration · UPBI" };
export default async function Page() {
  const user = await currentUser(await headers());
  if (!user) redirect("/sign-in?returnTo=%2Fadmin%2Fbilling");
  const state = await transaction((db) => billingSettings(db, user)).catch(
    (error: unknown) => {
      if (error instanceof HttpError && error.status === 403) notFound();
      throw error;
    },
  );
  return (
    <div className="settings-app">
      <SettingsHeader location="Site administration" email={user.email} />
      <BillingAdmin initial={state} />
    </div>
  );
}
