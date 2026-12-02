import { AsyncLocalStorage } from "node:async_hooks";
import { hash } from "../common";

export const capabilities = {
  "brain:read": "Read selected company records",
  "knowledge:propose": "Propose sourced changes for review",
  "source:hubspot-segments":
    "Read HubSpot company segments and submit their companies and ICP drafts for review",
  "scan:write": "Start or continue a website scan",
  "memory:read": "Recall permitted memories",
  "memory:write": "Save private memories or submit them for review",
  "memory:team": "Save memories directly to a delegated team audience",
  "skill:read": "Read approved Skills",
  "skill:propose": "Propose Skills for review",
} as const;
export const actorForUser = (id: string) => hash("user:" + id);
// Only the server can carry a reviewed grant through the provider's code issuance.
// Each request gets its own reference, including concurrent requests in one session.
export const consentContext = new AsyncLocalStorage<{
  id: string;
  userId: string;
}>();
export const registeringClient = new AsyncLocalStorage<boolean>();

export function siteOrigin() {
  const configured = process.env.UPBI_BASE_URL;
  if (!configured) return null;
  try {
    const u = new URL(configured);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (
      (u.protocol !== "https:" && !(local && u.protocol === "http:")) ||
      u.username ||
      u.password ||
      u.pathname !== "/" ||
      u.search ||
      u.hash
    )
      return null;
    return u.origin;
  } catch {
    return null;
  }
}
export function authConfigured() {
  return Boolean(
    siteOrigin() &&
    process.env.DATABASE_URL &&
    (process.env.BETTER_AUTH_SECRET?.length ?? 0) >= 32,
  );
}
export function signInMethods() {
  const vars = process.env;
  return {
    email: Boolean(vars.RESEND_API_KEY || (vars.SMTP_URL && vars.SMTP_FROM)),
    google: Boolean(vars.GOOGLE_CLIENT_ID && vars.GOOGLE_CLIENT_SECRET),
    microsoft: Boolean(
      vars.MICROSOFT_CLIENT_ID && vars.MICROSOFT_CLIENT_SECRET,
    ),
    slack: Boolean(vars.SLACK_CLIENT_ID && vars.SLACK_CLIENT_SECRET),
    github: Boolean(vars.GITHUB_CLIENT_ID && vars.GITHUB_CLIENT_SECRET),
    chatgpt: Boolean(vars.OPENAI_SIGNIN_CLIENT_ID),
  };
}
/** Allow only a local page to receive a user after sign-in. */
export function returnPath(input: unknown, fallback = "/workspace") {
  if (
    typeof input !== "string" ||
    !input.startsWith("/") ||
    input.startsWith("//") ||
    /[\\\u0000-\u001f]/.test(input)
  )
    return fallback;
  const u = new URL(input, "https://upbi.invalid");
  return u.origin === "https://upbi.invalid" ? u.pathname + u.search : fallback;
}
