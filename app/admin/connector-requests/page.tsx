import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminRole, currentUser } from "@/server/site-access";
import {
  connectorRequests,
  reviewConnectorRequest,
} from "@/server/connections/requests";
import { transaction } from "@/server/db";
import { SettingsHeader } from "@/ui/company-settings";
import "@/ui/settings.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connector requests · UPBI" };

export default async function ConnectorRequests() {
  const user = await currentUser(new Headers(await headers()));
  if (!user) redirect("/sign-in?returnTo=%2Fadmin%2Fconnector-requests");
  if (!(await transaction((db) => adminRole(db, user)))) notFound();
  const rows = await transaction((db) => connectorRequests(db, user));
  async function markReviewed(form: FormData) {
    "use server";
    const owner = await currentUser(new Headers(await headers()));
    if (!owner) redirect("/sign-in");
    const request = z.uuid().safeParse(form.get("request"));
    if (!request.success) notFound();
    await transaction((db) => reviewConnectorRequest(db, owner, request.data));
    revalidatePath("/admin/connector-requests");
  }
  return (
    <div className="settings-app">
      <SettingsHeader location="Site administration" email={user.email} />
      <main className="settings-index">
        <div className="settings-titlebar">
          <h1>Connector requests</h1>
          <Link className="settings-back" href="/admin">
            Site administration
          </Link>
        </div>
        {!rows.length && <p>No connector requests yet.</p>}
        {rows.map((row) => (
          <article key={row.id} className="set-row">
            <div>
              <h2>{row.name}</h2>
              <small>
                {row.company}
                {row.email && ` · ${row.email}`} ·{" "}
                {row.created_at.toISOString().slice(0, 10)}
              </small>
              <p>{row.use_case}</p>
            </div>
            {row.reviewed_at ? (
              <span>Reviewed</span>
            ) : (
              <form action={markReviewed}>
                <input type="hidden" name="request" value={row.id} />
                <button className="set-button">Mark reviewed</button>
              </form>
            )}
          </article>
        ))}
      </main>
    </div>
  );
}
