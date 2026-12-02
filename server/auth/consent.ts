import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { id, hash, bad, forbidden, invalid, HttpError } from "../common";
import { pool, transaction } from "../db";
import { identity, userSession } from "./index";
import {
  actorForUser,
  capabilities,
  consentContext,
  registeringClient,
  siteOrigin,
} from "./settings";

export type PageSearch = Record<string, string | string[] | undefined>;
export function queryString(input: PageSearch) {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "string") out.append(key, value);
    else for (const v of value ?? []) out.append(key, v);
  }
  return out.toString();
}
export async function verifiedRequest(query: string) {
  if (!query || query.length > 24000) return null;
  const params = new URLSearchParams(query);
  if (!params.has("sig")) return null;
  const signedNames = new Set(params.getAll("ba_param"));
  if (
    !signedNames.size ||
    !signedNames.has("client_id") ||
    !signedNames.has("redirect_uri")
  )
    return null;
  for (const key of params.keys())
    if (key !== "sig" && !signedNames.has(key)) return null;
  if (
    !(await verifyOAuthQueryParams(query, (await identity().$context).secret))
  )
    return null;
  return params;
}
export function requestedScopes(params: URLSearchParams) {
  return (params.get("scope") || "")
    .split(" ")
    .filter((scope) => scope in capabilities);
}
export async function grantOptions(actor: string) {
  const { rows } = await pool().query(
    `SELECT b.id,b.name,COALESCE((SELECT json_agg(json_build_object('id',item.id,'label',item.label,'kind',item.kind,
       'revision',item.revision,'privateSource',item.restricted,'summary',item.summary) ORDER BY item.label,item.id)
      FROM (SELECT k.id,COALESCE(NULLIF(k.data->>'label',''),NULLIF(k.data->>'name',''),r.label,k.id) AS label,
       'knowledge'::text AS kind,k.revision,s.restricted,COALESCE(k.data->>'body',k.data->>'name') AS summary
       FROM knowledge k LEFT JOIN website_records r ON r.brain=k.brain AND r.id=k.id
       JOIN sources s ON s.brain=k.brain AND s.id=k.source_id AND s.active
       WHERE k.brain=b.id AND k.approved AND k.visibility='grantable'
       UNION ALL SELECT i.id,i.title,i.kind,i.revision,false,NULL::text FROM work_items i WHERE i.brain=b.id AND i.visibility='company' AND NOT i.retired) item), '[]'::json) AS records
     FROM website_members m JOIN brains b ON b.id=m.brain LEFT JOIN site_workspace_status w ON w.brain=b.id
     WHERE m.actor=$1 AND m.role='owner' AND w.suspended IS NOT TRUE ORDER BY b.name,b.id`,
    [actor],
  );
  return rows as {
    id: string;
    name: string;
    records: {
      id: string;
      label: string;
      kind: string;
      revision: number;
      privateSource: boolean;
      summary: string | null;
    }[];
  }[];
}
export async function friendlyClient(clientId: string) {
  const {
    rows: [client],
  } = await pool().query(
    'SELECT name FROM "oauthClient" WHERE "clientId"=$1 AND disabled IS NOT TRUE',
    [clientId],
  );
  return client ? ((client.name || clientId) as string) : null;
}
export async function decideConsent(headers: Headers, form: FormData) {
  const owner = await userSession(headers);
  if (!owner) throw invalid();
  const raw = String(form.get("query") || "");
  const params = await verifiedRequest(raw);
  if (
    !params ||
    !params.getAll("resource").includes(siteOrigin() + "/mcp") ||
    params.getAll("resource").length !== 1
  )
    throw bad();
  const clientId = params.get("client_id")!;
  if (!(await friendlyClient(clientId))) throw bad();
  const accept = form.get("decision") === "approve";
  if (!accept)
    return (
      await identity().api.oauth2Consent({
        body: { oauth_query: raw, accept: false },
        headers: new Headers(headers),
      })
    ).url;
  const actor = actorForUser(owner.user.id);
  const choices = await grantOptions(actor);
  const brain = choices.find((b) => b.id === form.get("brain"));
  if (!brain) throw forbidden();
  const scopes = [...new Set(form.getAll("scope").map(String))];
  const records = [...new Set(form.getAll("record").map(String))];
  const allowedScopes = requestedScopes(params);
  const days = Number(form.get("days"));
  if (
    ![1, 7, 14, 30, 90].includes(days) ||
    !scopes.length ||
    scopes.some((s) => !allowedScopes.includes(s)) ||
    records.some((r) => !brain.records.some((k) => k.id === r))
  )
    throw bad();
  const stale = () =>
    new HttpError(
      409,
      "stale_consent",
      "A selected record changed while this request was open.",
    );
  const seen = brain.records.filter((r) => records.includes(r.id));
  for (const record of seen) {
    if (Number(form.get("revision:" + record.id)) !== record.revision)
      throw stale();
  }
  const revisions = seen
    .filter((item) => item.kind === "knowledge")
    .map((item) => ({ id: item.id, revision: item.revision }));
  const grantId = id(),
    requestHash = hash(raw);
  const oauthScopes = [...scopes];
  if (
    form.get("offline") === "yes" &&
    params.get("scope")?.split(" ").includes("offline_access")
  )
    oauthScopes.push("offline_access");
  await transaction(async (db) => {
    const insert = await db.query(
      `INSERT INTO assistant_consents
      (id,brain,user_id,actor,client_id,scopes,record_ids,expires_at,request_hash)
      SELECT $1,m.brain,$3,m.actor,$5,$6,$7,now()+($8::int*interval '1 day'),$9
      FROM website_members m LEFT JOIN site_workspace_status w ON w.brain=m.brain
      WHERE m.brain=$2 AND m.actor=$4 AND m.role='owner' AND w.suspended IS NOT TRUE
      ON CONFLICT(request_hash) DO NOTHING`,
      [
        grantId,
        brain.id,
        owner.user.id,
        actor,
        clientId,
        scopes,
        records,
        days,
        requestHash,
      ],
    );
    if (!insert.rowCount) throw forbidden();
    if (revisions.length) {
      const released = await db.query(
        `INSERT INTO assistant_releases(consent_id,brain,record_id,revision)
        SELECT $1,k.brain,k.id,k.revision FROM jsonb_to_recordset($3::jsonb) AS chosen(id text,revision int)
        JOIN knowledge k ON k.brain=$2 AND k.id=chosen.id AND k.revision=chosen.revision AND k.approved AND k.visibility='grantable'
        JOIN sources s ON s.brain=k.brain AND s.id=k.source_id AND s.active`,
        [grantId, brain.id, JSON.stringify(revisions)],
      );
      if (released.rowCount !== revisions.length) throw stale();
    }
  });
  try {
    const result = await consentContext.run(
      { id: grantId, userId: owner.user.id },
      () =>
        identity().api.oauth2Consent({
          headers: new Headers(headers),
          body: {
            accept: true,
            scope: oauthScopes.join(" "),
            oauth_query: raw,
          },
        }),
    );
    const next = new URL(result.url, siteOrigin()!);
    if (!next.searchParams.has("code")) throw bad();
    return next.toString();
  } catch (error) {
    await pool().query(
      "UPDATE assistant_consents SET revoked_at=now() WHERE id=$1",
      [grantId],
    );
    throw error;
  }
}
export async function revokeConsent(userId: string, grantId: string) {
  await transaction(async (db) => {
    const revoked = await db.query(
      "UPDATE assistant_consents SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1 AND user_id=$2 RETURNING id",
      [grantId, userId],
    );
    if (!revoked.rowCount) throw forbidden();
    await db.query(
      'DELETE FROM "oauthConsent" WHERE "referenceId"=$1 AND "userId"=$2',
      [grantId, userId],
    );
    await db.query(
      'UPDATE "oauthRefreshToken" SET revoked=COALESCE(revoked,now()) WHERE "referenceId"=$1 AND "userId"=$2',
      [grantId, userId],
    );
  });
}
export function allowedClient(name: string, callback: string) {
  if (name === "Reference CLI")
    return callback === "http://127.0.0.1/oauth/callback";
  if (name === "Claude")
    return callback === "https://claude.ai/api/mcp/auth_callback";
  if (name !== "ChatGPT") return false;
  try {
    const u = new URL(callback);
    return (
      u.origin === "https://chatgpt.com" &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      (u.pathname === "/connector_platform_oauth_redirect" ||
        /^\/connector\/oauth\/[a-zA-Z0-9_-]+$/.test(u.pathname))
    );
  } catch {
    return false;
  }
}
export async function registerAssistant(
  headers: Headers,
  name: string,
  callback: string,
  portable = false,
) {
  const owner = await userSession(headers);
  const native = name === "Reference CLI";
  if (
    !owner ||
    !allowedClient(name, callback) ||
    !(await grantOptions(actorForUser(owner.user.id))).length
  )
    throw forbidden();
  return registeringClient.run(true, () =>
    identity().api.adminCreateOAuthClient({
      headers: new Headers(headers),
      body: {
        client_name: name,
        redirect_uris: [callback],
        resources: [siteOrigin() + "/mcp"],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        application_type: native ? "native" : "web",
        token_endpoint_auth_method:
          native || (name === "ChatGPT" && portable)
            ? "none"
            : "client_secret_post",
        scope: ["offline_access", ...Object.keys(capabilities)].join(" "),
        require_pkce: true,
      },
    }),
  );
}
