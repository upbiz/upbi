import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { identity, authConfigured } from "@/server/auth";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  if (!authConfigured())
    return Response.json({ error: "identity_unconfigured" }, { status: 503 });
  return oauthProviderAuthServerMetadata(identity(), {
    headers: { "Access-Control-Allow-Origin": "*" },
  })(request);
}
