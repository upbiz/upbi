import { authConfigured, identity } from "@/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  if (!authConfigured())
    return Response.json({ error: "identity_unconfigured" }, { status: 503 });
  const path = new URL(request.url).pathname.replace(/^\/api\/auth\//, "");
  const publicRoutes = new Set([
    "sign-in/social",
    "sign-in/magic-link",
    "magic-link/verify",
    "link-social",
    "list-accounts",
    "get-session",
    "sign-out",
    "jwks",
    "oauth2/authorize",
    "oauth2/token",
    "oauth2/revoke",
    ".well-known/oauth-authorization-server",
    "siwc/start",
    "siwc/callback",
  ]);
  // UPBI's consent form is the only entry that can attach company records to an OAuth code.
  if (
    !publicRoutes.has(path) &&
    !/^callback\/(google|microsoft|github|slack)$/.test(path)
  )
    return Response.json({ error: "unavailable" }, { status: 404 });
  return identity().handler(request);
}
export { handle as GET, handle as POST };
