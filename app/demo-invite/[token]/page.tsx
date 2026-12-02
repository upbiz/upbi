import { HttpError } from "@/server/common";
import { sharedDemo } from "@/server/demo-content/links";
import { currentUser } from "@/server/site-access";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import "@/app/sign-in/identity.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Accept UPBI demo",
  robots: { index: false },
  referrer: "no-referrer",
};
export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const demo = await sharedDemo(token).catch((error) => {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  });
  const user = await currentUser(await headers());
  const path = "/demo-invite/" + token;
  return (
    <main className="identity-page">
      <div className="identity-top">
        <span className="identity-brand">
          <img width="28" height="28" src="/icon.svg" alt="" /> UPBI
        </span>
      </div>
      <section className="identity-panel">
        <p>Unlisted demo invitation</p>
        <h1>{demo.name}</h1>
        <p>
          {demo.category} · {demo.fields.length} populated fields
        </p>
        <p>
          Accept to create a private workspace with the knowledge and sources
          ready for review.
        </p>
        {user?.emailVerified ? (
          <form method="post" action={path + "/accept"}>
            <button className="id-button primary">Accept demo</button>
          </form>
        ) : (
          <a
            className="id-button"
            href={"/sign-in?returnTo=" + encodeURIComponent(path)}
          >
            {user ? "Verify email to accept" : "Sign in to accept"}
          </a>
        )}
      </section>
    </main>
  );
}
