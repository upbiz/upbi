import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { pool } from "../db";
import { invalid } from "../common";
import { authConfigured, capabilities, siteOrigin } from "./settings";
import { identity } from "./provider";
export {
  actorForUser,
  authConfigured,
  capabilities,
  siteOrigin,
  signInMethods,
} from "./settings";
export { identity } from "./provider";

export async function userSession(headers: Headers) {
  if (!authConfigured()) return null;
  const result = await identity().api.getSession({ headers });
  if (!result) return null;
  const suspended = await pool().query(
    "SELECT 1 FROM site_account_status WHERE user_id=$1 AND suspended",
    [result.user.id],
  );
  return suspended.rowCount ? null : result;
}
export type ResourceAccess = {
  id: string;
  brain: string;
  actor: string;
  clientId: string;
  scopes: string[];
  recordIds: string[];
};
export async function resourceAccess(
  request: Request,
): Promise<ResourceAccess> {
  const origin = siteOrigin();
  if (!authConfigured() || !origin || !request.headers.has("authorization"))
    throw invalid();
  let token;
  try {
    // Verify against this installation's own JWKS, including when the owner UI is private.
    token = await oauthProviderResourceClient(identity())
      .getActions()
      .verifyAccessTokenRequest(request, {
        verifyOptions: {
          issuer: origin + "/api/auth",
          audience: origin + "/mcp",
          typ: "at+jwt",
          requiredClaims: ["azp", "sub", "upbi_grant", "exp"],
        },
      });
  } catch {
    throw invalid();
  }
  if (
    typeof token.upbi_grant !== "string" ||
    typeof token.azp !== "string" ||
    typeof token.sub !== "string" ||
    typeof token.scope !== "string"
  )
    throw invalid();
  const {
    rows: [g],
  } = await pool().query(
    `SELECT g.id,g.brain,g.actor,g.client_id,g.scopes,o.scopes AS provider_scopes,
       ARRAY(SELECT sel.id FROM unnest(g.record_ids) WITH ORDINALITY sel(id,ord)
         WHERE EXISTS(SELECT 1 FROM knowledge k JOIN sources s ON s.brain=k.brain AND s.id=k.source_id
           WHERE k.brain=g.brain AND k.id=sel.id AND k.approved AND k.visibility='grantable' AND s.active AND
             (NOT s.restricted OR EXISTS(SELECT 1 FROM assistant_releases r
              WHERE r.consent_id=g.id AND r.brain=k.brain AND r.record_id=k.id AND r.revision=k.revision)))
           OR EXISTS(SELECT 1 FROM work_items i WHERE i.brain=g.brain AND i.id=sel.id AND i.visibility='company' AND NOT i.retired)
         ORDER BY sel.ord) AS record_ids
     FROM assistant_consents g
     JOIN website_members m ON m.brain=g.brain AND m.actor=g.actor AND m.role='owner'
     JOIN "oauthClient" c ON c."clientId"=g.client_id AND c.disabled IS NOT TRUE
     JOIN "oauthConsent" o ON o."referenceId"=g.id AND o."userId"=g.user_id AND o."clientId"=g.client_id
     LEFT JOIN site_account_status a ON a.user_id=g.user_id
     LEFT JOIN site_workspace_status w ON w.brain=g.brain
     WHERE g.id=$1 AND g.client_id=$2 AND g.user_id=$3 AND g.revoked_at IS NULL AND g.expires_at>now()
       AND a.suspended IS NOT TRUE AND w.suspended IS NOT TRUE`,
    [token.upbi_grant, token.azp, token.sub],
  );
  if (!g) throw invalid();
  const tokenScopes = new Set(token.scope.split(" "));
  return {
    id: g.id,
    brain: g.brain,
    actor: g.actor,
    clientId: g.client_id,
    recordIds: g.record_ids,
    scopes: g.scopes.filter(
      (scope: string) =>
        scope in capabilities &&
        tokenScopes.has(scope) &&
        g.provider_scopes.includes(scope),
    ),
  };
}
