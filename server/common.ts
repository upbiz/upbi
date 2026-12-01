import { createHash, randomBytes, randomUUID } from "node:crypto";
import profile from "../docs/contract/order-context.profile.json";
import registry from "../docs/contract/registry.json";
export { profile, registry };
export const profileId = profile.id;
export const id = () => randomUUID();
export const secret = () => randomBytes(32).toString("base64url");
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function canonical(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(canonical);
  if (obj && typeof obj === "object")
    return Object.fromEntries(
      Object.entries(obj)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return obj;
}
export const digest = (obj: unknown) => hash(JSON.stringify(canonical(obj)));
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export const unavailable = () =>
  new HttpError(404, "unavailable", "Record unavailable.");
export const forbidden = () =>
  new HttpError(403, "forbidden", "Action unavailable.");
export const invalid = () =>
  new HttpError(401, "invalid_grant", "Authentication required.");
export const bad = () =>
  new HttpError(400, "invalid_request", "Invalid request.");
export type Item = {
  id: string;
  type: string;
  revision: number;
  [key: string]: any;
};
export type Scope = {
  appId: string;
  principalId: string;
  profile: string;
  expiresAt: string;
  actions: string[];
  readRecordIds: string[];
  citationSourceIds: string[];
  releaseOnIssue: { recordId: string; revision: number }[];
  proposalTargets: { recordId: string; fieldId: string }[];
};
export type Grant = {
  id: string;
  brain: string;
  app_name: string;
  app_id: string;
  scope: Scope;
  expires_at: Date;
  revoked_at: Date | null;
};
export type Brain = { id: string; issuer: string; name: string };
export function localDemo(request: Request) {
  if (process.env.VERCEL === "1") {
    if (
      process.env.VERCEL_ENV === "production" &&
      process.env.UPBI_REQUIRE_SIGNIN === "1"
    )
      throw unavailable();
    const host = request.headers.get("host");
    const stableHosts = (process.env.UPBI_PRIVATE_PILOT_HOSTS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    const preview =
      process.env.VERCEL_ENV === "preview" &&
      process.env.UPBI_PRIVATE_PREVIEW === "1";
    const pilot =
      process.env.VERCEL_ENV === "production" && stableHosts.length > 0;
    const allowed = [
      process.env.VERCEL_URL,
      process.env.VERCEL_BRANCH_URL,
      ...(pilot ? stableHosts : []),
    ];
    if ((!preview && !pilot) || !host || !allowed.includes(host))
      throw unavailable();
    return "https://" + host;
  }
  const origin = process.env.UPBI_BASE_URL;
  if (process.env.UPBI_DEMO !== "1" || !origin) throw unavailable();
  const configured = new URL(origin);
  // Next can normalize a loopback IP to localhost in request.url. The incoming Host
  // must still match the explicitly configured, local-only listener.
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(configured.hostname) ||
    request.headers.get("host") !== configured.host
  )
    throw unavailable();
  return origin;
}
export function originCheck(request: Request) {
  if (
    request.headers.get("origin") !==
    (process.env.VERCEL === "1"
      ? localDemo(request)
      : new URL(process.env.UPBI_BASE_URL ?? request.url).origin)
  )
    throw forbidden();
}
