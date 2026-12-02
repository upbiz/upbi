import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { transaction } from "@/server/db";
import { HttpError } from "@/server/common";
import { currentUser } from "@/server/site-access";
import { ownerBilling } from "@/server/billing/settings";
import { SettingsHeader } from "@/ui/company-settings";
import { WorkspaceBilling } from "@/ui/workspace-billing";
import "@/ui/settings.css";
import "@/ui/billing.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Billing and usage · UPBI" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ brain: string }>;
  searchParams: Promise<{ billing?: string }>;
}) {
  const { brain } = await params;
  const user = await currentUser(await headers());
  if (!user)
    redirect(
      "/sign-in?returnTo=" +
        encodeURIComponent(
          "/workspace/" + encodeURIComponent(brain) + "/billing",
        ),
    );
  const state = await transaction(
    (db) => ownerBilling(db, brain, user),
    true,
  ).catch((error: unknown) => {
    if (error instanceof HttpError && [403, 404].includes(error.status))
      notFound();
    throw error;
  });
  const { billing } = await searchParams;
  return (
    <div className="settings-app">
      <SettingsHeader location={state.name} email={user.email} />
      <WorkspaceBilling
        brain={brain}
        initial={state}
        returned={
          billing === "success" || billing === "canceled" ? billing : null
        }
      />
    </div>
  );
}
