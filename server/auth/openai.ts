import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import {
  createAuthEndpoint,
  getSessionFromCtx,
  APIError,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { hash, id, secret } from "../common";
import { pool, transaction } from "../db";
import { returnPath, siteOrigin } from "./settings";

const issuer = "https://auth.openai.com";
type Discovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
};
let cached:
  { expires: number; document: Discovery; keys: JWTVerifyGetKey } | undefined;
async function discovery() {
  if (cached && cached.expires > Date.now()) return cached;
  const response = await fetch(issuer + "/.well-known/openid-configuration", {
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Sign-in discovery unavailable.");
  const document = (await response.json()) as Discovery;
  if (
    document.issuer !== issuer ||
    ![
      document.authorization_endpoint,
      document.token_endpoint,
      document.jwks_uri,
    ].every(
      (endpoint) =>
        typeof endpoint === "string" && new URL(endpoint).origin === issuer,
    )
  )
    throw new Error("Unexpected OpenAI issuer metadata.");
  cached = {
    expires: Date.now() + 3600000,
    document,
    keys: createRemoteJWKSet(new URL(document.jwks_uri)),
  };
  return cached;
}
export async function verifiedOpenAIIdentity(
  token: string,
  keys: JWTVerifyGetKey,
  client: string,
  nonce: string,
) {
  const { payload } = await jwtVerify(token, keys, {
    issuer,
    audience: client,
    algorithms: ["RS256"],
    requiredClaims: ["iss", "aud", "sub", "exp", "iat", "nonce"],
    clockTolerance: 5,
  });
  if (
    typeof payload.sub !== "string" ||
    !payload.sub.trim() ||
    typeof payload.nonce !== "string" ||
    !timingSafeEqual(
      Buffer.from(hash(nonce)),
      Buffer.from(hash(payload.nonce)),
    ) ||
    !payload.iat ||
    payload.iat > Date.now() / 1000 + 5 ||
    (Array.isArray(payload.aud) &&
      payload.aud.length > 1 &&
      payload.azp !== client) ||
    (payload.azp !== undefined && payload.azp !== client)
  )
    throw new Error("Invalid sign-in identity.");
  const email =
    payload.email_verified === true &&
    typeof payload.email === "string" &&
    z.email().safeParse(payload.email).success
      ? payload.email.toLowerCase()
      : null;
  return {
    subject: payload.sub,
    email,
    name: typeof payload.name === "string" ? payload.name.slice(0, 200) : null,
  };
}
const stateCookie = "upbi_openai_browser";
const linkCookie = "upbi_openai_link";
const cookie = () =>
  ({
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: siteOrigin()?.startsWith("https:") === true,
    maxAge: 600,
  }) as const;
const callback = () => siteOrigin() + "/api/auth/siwc/callback";
const unavailable = () =>
  new APIError("BAD_REQUEST", {
    message: "This sign-in attempt expired or could not be verified.",
  });
function formEncode(value: string) {
  return new URLSearchParams({ v: value }).toString().slice(2);
}

export function openaiIdentity() {
  return {
    id: "upbi-chatgpt-sign-in",
    endpoints: {
      startChatGPTSignIn: createAuthEndpoint(
        "/siwc/start",
        {
          method: "GET",
          query: z.object({ returnTo: z.string().optional() }),
        },
        async (ctx) => {
          const client = process.env.OPENAI_SIGNIN_CLIENT_ID;
          if (!client) throw new APIError("NOT_FOUND");
          const { document } = await discovery();
          const state = secret(),
            browser = secret(),
            verifier = secret(),
            nonce = secret();
          await transaction(async (db) => {
            await db.query(
              "DELETE FROM auth_openai_transactions WHERE expires_at <= now()",
            );
            await db.query(
              "DELETE FROM auth_openai_links WHERE expires_at <= now()",
            );
            await db.query(
              "INSERT INTO auth_openai_transactions VALUES ($1,$2,$3,$4,$5,now()+interval '10 minutes')",
              [
                hash(state),
                hash(browser),
                verifier,
                nonce,
                returnPath(ctx.query.returnTo),
              ],
            );
          });
          const url = new URL(document.authorization_endpoint);
          url.search = new URLSearchParams({
            client_id: client,
            redirect_uri: callback(),
            response_type: "code",
            scope: "openid profile email",
            state,
            nonce,
            code_challenge_method: "S256",
            code_challenge: createHash("sha256")
              .update(verifier)
              .digest("base64url"),
          }).toString();
          ctx.setCookie(stateCookie, browser, cookie());
          throw ctx.redirect(url.href);
        },
      ),
      finishChatGPTSignIn: createAuthEndpoint(
        "/siwc/callback",
        {
          method: "GET",
          query: z.object({
            code: z.string().optional(),
            state: z.string().optional(),
            error: z.string().optional(),
            iss: z.string().optional(),
          }),
        },
        async (ctx) => {
          const client = process.env.OPENAI_SIGNIN_CLIENT_ID;
          const browser = ctx.getCookie(stateCookie);
          if (!client || !ctx.query.state || !browser) throw unavailable();
          const {
            rows: [attempt],
          } = await pool().query(
            "DELETE FROM auth_openai_transactions WHERE state_hash=$1 AND browser_hash=$2 AND expires_at>now() RETURNING *",
            [hash(ctx.query.state), hash(browser)],
          );
          ctx.setCookie(stateCookie, "", { ...cookie(), maxAge: 0 });
          if (!attempt || (ctx.query.iss && ctx.query.iss !== issuer))
            throw unavailable();
          if (!ctx.query.code || ctx.query.error)
            throw ctx.redirect("/sign-in?error=provider");
          let identity: Awaited<ReturnType<typeof verifiedOpenAIIdentity>>;
          try {
            const { document, keys } = await discovery();
            const credential = process.env.OPENAI_SIGNIN_CLIENT_SECRET;
            const params = new URLSearchParams({
              grant_type: "authorization_code",
              code: ctx.query.code,
              redirect_uri: callback(),
              code_verifier: attempt.verifier,
            });
            const headers: Record<string, string> = {
              "Content-Type": "application/x-www-form-urlencoded",
            };
            if (credential)
              headers.Authorization =
                "Basic " +
                Buffer.from(
                  formEncode(client) + ":" + formEncode(credential),
                ).toString("base64");
            else params.set("client_id", client);
            const response = await fetch(document.token_endpoint, {
              method: "POST",
              headers,
              body: params,
              redirect: "error",
              signal: AbortSignal.timeout(10000),
              cache: "no-store",
            });
            if (!response.ok) throw unavailable();
            const tokens = await response.json();
            if (typeof tokens.id_token !== "string") throw unavailable();
            identity = await verifiedOpenAIIdentity(
              tokens.id_token,
              keys,
              client,
              attempt.nonce,
            );
          } catch {
            throw unavailable();
          }
          const ticket = secret();
          const priorSession = await getSessionFromCtx(ctx);
          const resolved = await transaction(async (db) => {
            await db.query(
              "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
              [JSON.stringify([issuer, client, identity.subject])],
            );
            const existing = await db.query(
              "SELECT user_id FROM auth_openai_identities WHERE issuer=$1 AND client_id=$2 AND subject=$3",
              [issuer, client, identity.subject],
            );
            if (existing.rowCount) return existing.rows[0].user_id as string;
            if (!priorSession && identity.email) {
              const userId = id();
              const created = await db.query(
                'INSERT INTO "user" (id,name,email,"emailVerified") VALUES ($1,$2,$3,true) ON CONFLICT (email) DO NOTHING',
                [
                  userId,
                  identity.name || identity.email.split("@")[0],
                  identity.email,
                ],
              );
              if (created.rowCount) {
                await db.query(
                  "INSERT INTO auth_openai_identities VALUES($1,$2,$3,$4)",
                  [issuer, client, identity.subject, userId],
                );
                return userId;
              }
            }
            // A matching address or a missing email requires explicit linking to a separately authenticated account.
            await db.query(
              "INSERT INTO auth_openai_links VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')",
              [
                hash(ticket),
                issuer,
                client,
                identity.subject,
                attempt.return_to,
              ],
            );
            return null;
          });
          if (!resolved) {
            ctx.setCookie(linkCookie, ticket, cookie());
            throw ctx.redirect("/sign-in/finish");
          }
          if (
            (
              await pool().query(
                "SELECT 1 FROM site_account_status WHERE user_id=$1 AND suspended",
                [resolved],
              )
            ).rowCount
          )
            throw new APIError("FORBIDDEN");
          const user = await ctx.context.internalAdapter.findUserById(resolved);
          if (!user) throw unavailable();
          const session = await ctx.context.internalAdapter.createSession(
            user.id,
          );
          if (!session) throw unavailable();
          await setSessionCookie(ctx, { session, user });
          throw ctx.redirect(attempt.return_to);
        },
      ),
    },
  } as const;
}

export async function linkOpenAIUser(ticket: string, userId: string) {
  return transaction(async (db) => {
    const {
      rows: [proof],
    } = await db.query(
      "DELETE FROM auth_openai_links WHERE ticket_hash=$1 AND expires_at>now() RETURNING *",
      [hash(ticket)],
    );
    if (!proof) return null;
    const link = await db.query(
      "INSERT INTO auth_openai_identities VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [proof.issuer, proof.client_id, proof.subject, userId],
    );
    if (!link.rowCount) {
      const current = await db.query(
        "SELECT 1 FROM auth_openai_identities WHERE issuer=$1 AND client_id=$2 AND subject=$3 AND user_id=$4",
        [proof.issuer, proof.client_id, proof.subject, userId],
      );
      if (!current.rowCount) return null;
    }
    return returnPath(proof.return_to);
  });
}
