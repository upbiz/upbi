import { siteOrigin, authConfigured, capabilities } from "@/server/auth";
export const dynamic = "force-dynamic";
export async function GET() {
  if (!authConfigured())
    return Response.json({ error: "identity_unconfigured" }, { status: 503 });
  const base = siteOrigin()!;
  return Response.json(
    {
      resource: base + "/mcp",
      authorization_servers: [base + "/api/auth"],
      scopes_supported: Object.keys(capabilities),
      bearer_methods_supported: ["header"],
    },
    {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=300",
      },
    },
  );
}
