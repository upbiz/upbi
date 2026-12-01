import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  actorForUser,
  authConfigured,
  capabilities,
  userSession,
} from "@/server/auth";
import {
  decideConsent,
  friendlyClient,
  grantOptions,
  queryString,
  requestedScopes,
  verifiedRequest,
  type PageSearch,
} from "@/server/auth/consent";
import { BrainSelection } from "./selection";
import { HttpError } from "@/server/common";
import "../sign-in/identity.css";
export const dynamic = "force-dynamic";
export const metadata = { title: "Authorize an assistant · UPBI" };
export default async function Consent({
  searchParams,
}: {
  searchParams: Promise<PageSearch>;
}) {
  const { notice, ...signedParams } = await searchParams;
  const query = queryString(signedParams);
  const request = authConfigured() ? await verifiedRequest(query) : null;
  const user = await userSession(await headers());
  if (request && !user)
    redirect("/sign-in?returnTo=" + encodeURIComponent("/consent?" + query));
  const client = request
    ? await friendlyClient(request.get("client_id") || "")
    : null;
  const scopes = request ? requestedScopes(request) : [];
  const brains = user ? await grantOptions(actorForUser(user.user.id)) : [];
  async function decide(data: FormData) {
    "use server";
    let destination;
    try {
      destination = await decideConsent(await headers(), data);
    } catch (error) {
      const original = String(data.get("query") || "");
      if (
        error instanceof HttpError &&
        error.status === 409 &&
        (await verifiedRequest(original))
      )
        redirect("/consent?" + original + "&notice=changed");
      if (
        error instanceof HttpError &&
        error.status === 400 &&
        (await verifiedRequest(original))
      )
        redirect("/consent?" + original + "&notice=selection");
      redirect("/consent?notice=expired");
    }
    redirect(destination);
  }
  return (
    <main className="identity-page">
      <div className="identity-top">
        <Link href="/" className="identity-brand">
          <img src="/icon.svg" alt="" width="28" height="28" /> UPBI
        </Link>
      </div>
      <section className="identity-panel id-wide">
        <h1>{client ? "Authorize " + client : "Assistant access"}</h1>
        {notice === "changed" && (
          <p role="alert">
            A selected record changed. Review the current revision before
            sharing it.
          </p>
        )}
        {notice === "selection" && (
          <p role="alert">
            Choose a company and at least one requested permission.
          </p>
        )}
        {notice === "expired" && (
          <p role="alert">
            This request is no longer available. Start a new connection from
            your assistant.
          </p>
        )}
        {!client || !request ? (
          <Link className="id-button" href="/consent/grants">
            Manage assistant grants
          </Link>
        ) : (
          <form action={decide} className="id-fields">
            <input type="hidden" name="query" value={query} />
            {brains.length ? (
              <BrainSelection brains={brains} />
            ) : (
              <p>
                A verified company owner can grant an assistant access.{" "}
                <Link href="/workspace">Create or claim a company brain</Link>
              </p>
            )}
            <fieldset className="id-divider">
              <legend>Permissions</legend>
              {scopes.map((s) => (
                <label key={s}>
                  <input
                    name="scope"
                    type="checkbox"
                    value={s}
                    defaultChecked={s === "brain:read"}
                  />
                  {capabilities[s as keyof typeof capabilities]}
                </label>
              ))}
            </fieldset>
            {request.get("scope")?.split(" ").includes("offline_access") && (
              <fieldset>
                <label>
                  <input type="checkbox" name="offline" value="yes" />
                  Allow reconnection until this grant expires
                </label>
              </fieldset>
            )}
            <label htmlFor="expires">Grant expires in</label>
            <select defaultValue="14" name="days" id="expires">
              {[1, 7, 14, 30, 90].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? "day" : "days"}
                </option>
              ))}
            </select>
            <div className="id-row">
              <button className="id-button" name="decision" value="deny">
                Decline
              </button>
              <button
                className="id-button id-primary"
                name="decision"
                value="approve"
                disabled={!brains.length}
              >
                Grant access
              </button>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}
