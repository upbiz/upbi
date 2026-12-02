import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { userSession, actorForUser, capabilities } from "@/server/auth";
import {
  registerAssistant,
  revokeConsent,
  grantOptions,
} from "@/server/auth/consent";
import { pool } from "@/server/db";
import { Registration } from "./registration";
import { siteOrigin } from "@/server/auth/settings";
import "../../sign-in/identity.css";
export const dynamic = "force-dynamic";
export const metadata = { title: "Assistant grants · UPBI" };
export default async function Grants({
  searchParams,
}: {
  searchParams: Promise<{ assistant?: string; brain?: string }>;
}) {
  const { assistant, brain } = await searchParams;
  const initialAssistant = assistant === "Claude" ? "Claude" : "ChatGPT";
  const selectedAssistant =
    assistant === "Claude" || assistant === "ChatGPT" ? assistant : undefined;
  const company = typeof brain === "string" ? brain : undefined;
  const query = new URLSearchParams();
  if (company) query.set("brain", company);
  if (selectedAssistant) query.set("assistant", selectedAssistant);
  const grantPage = "/consent/grants" + (query.size ? "?" + query : "");
  const user = await userSession(await headers());
  if (!user) redirect("/sign-in?returnTo=" + encodeURIComponent(grantPage));
  const { rows } = await pool().query(
    `SELECT g.*,b.name,c.name AS client_name FROM assistant_consents g
    JOIN brains b ON b.id=g.brain JOIN "oauthClient" c ON c."clientId"=g.client_id
    WHERE g.user_id=$1 AND ($2::text IS NULL OR g.brain=$2)
      AND ($3::text IS NULL OR c.name=$3) ORDER BY g.created_at DESC`,
    [user.user.id, company ?? null, selectedAssistant ?? null],
  );
  const ownsBrain = (await grantOptions(actorForUser(user.user.id))).some(
    ({ id }) => !company || id === company,
  );
  async function revoke(form: FormData) {
    "use server";
    const current = await userSession(await headers());
    if (!current) redirect("/sign-in");
    await revokeConsent(current.user.id, String(form.get("grant")));
    revalidatePath("/consent/grants");
  }
  async function register(
    _previous: { id?: string; secret?: string; error?: string },
    form: FormData,
  ) {
    "use server";
    try {
      const result = await registerAssistant(
        await headers(),
        String(form.get("name")),
        String(form.get("callback")),
        form.get("registration") === "portable",
      );
      return {
        id: result.client_id as string,
        secret: result.client_secret as string,
      };
    } catch {
      return {
        error:
          "Registration failed. Check the assistant’s exact callback URL and your owner access.",
      };
    }
  }
  return (
    <main className="identity-page">
      <div className="identity-top">
        <Link href="/workspace" className="identity-brand">
          UPBI
        </Link>
      </div>
      <section className="identity-panel id-wide">
        <h1>Assistant grants</h1>
        {!rows.length && <p>No assistant has a grant from your account yet.</p>}
        {rows.map((g) => (
          <article className="id-fields id-divider" key={g.id}>
            <h2>
              {g.client_name} · {g.name}
            </h2>
            <p>
              {g.revoked_at
                ? "Revoked"
                : new Date(g.expires_at) <= new Date()
                  ? "Expired"
                  : "Expires " +
                    new Date(g.expires_at).toLocaleDateString("en-US", {
                      dateStyle: "medium",
                      timeZone: "UTC",
                    })}
            </p>
            <p>
              {g.scopes
                .map(
                  (s: string) => capabilities[s as keyof typeof capabilities],
                )
                .join(" · ")}
            </p>
            <details>
              <summary>{g.record_ids.length} selected records</summary>
              {g.record_ids.map((r: string) => (
                <div key={r}>
                  <code>{r}</code>
                </div>
              ))}
            </details>
            {!g.revoked_at && new Date(g.expires_at) > new Date() && (
              <form action={revoke}>
                <input type="hidden" name="grant" value={g.id} />
                <button className="id-button">Revoke access</button>
              </form>
            )}
          </article>
        ))}
        {ownsBrain && (
          <Registration
            action={register}
            initialAssistant={initialAssistant}
            endpoint={siteOrigin() ? siteOrigin() + "/mcp" : undefined}
          />
        )}
        <Link
          className="identity-footer"
          href={
            company
              ? "/?" + new URLSearchParams({ company, panel: "apps" })
              : "/workspace"
          }
        >
          {company ? "Back to apps & assistants" : "Back to workspace"}
        </Link>
      </section>
    </main>
  );
}
