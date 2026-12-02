import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { transaction } from "@/server/db";
import { HttpError } from "@/server/common";
import { currentUser } from "@/server/site-access";
import { demoPreview } from "@/server/demo-content";
import { DemoWorkspace } from "@/ui/demo-workspace";
import "../../../demo/demo.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Demo draft preview · UPBI",
  robots: { index: false },
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ sample?: string }>;
}) {
  const sample = (await searchParams).sample;
  if (!sample) notFound();
  const user = await currentUser(await headers());
  if (!user)
    redirect(
      "/sign-in?returnTo=" +
        encodeURIComponent(
          "/admin/demos/preview?sample=" + encodeURIComponent(sample),
        ),
    );
  const draft = await transaction((db) => demoPreview(db, user, sample)).catch(
    (error) => {
      if (error instanceof HttpError && [403, 404].includes(error.status))
        notFound();
      throw error;
    },
  );
  return <DemoWorkspace samples={[draft]} preview />;
}
