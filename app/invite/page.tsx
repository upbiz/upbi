import { headers } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { currentUser } from "@/server/site-access";
import { transaction } from "@/server/db";
import { hash } from "@/server/common";
export const dynamic = "force-dynamic";
export default async function Invite({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  if (!code || code.length !== 43) notFound();
  const user = await currentUser(await headers());
  if (!user)
    redirect("/sign-in?returnTo=" + encodeURIComponent("/invite?code=" + code));
  const invite = (
    await transaction(
      (db) =>
        db.query(
          "SELECT email FROM site_invitations WHERE token_hash=$1 AND expires_at>now() AND accepted_at IS NULL",
          [hash(code)],
        ),
      true,
    )
  ).rows[0];
  if (
    !invite ||
    !user.emailVerified ||
    invite.email !== user.email.toLowerCase()
  )
    notFound();
  return (
    <main style={{ maxWidth: 560, margin: "12vh auto", padding: 24 }}>
      <h1>Join this UPBI installation</h1>
      <p>{invite.email}</p>
      <form method="post" action="/account/invitation">
        <input type="hidden" name="code" value={code} />
        <button type="submit">Accept invitation</button>
      </form>
    </main>
  );
}
