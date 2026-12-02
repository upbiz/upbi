import { actorForUser, siteOrigin } from "@/server/auth/settings";
import { invalid, unavailable } from "@/server/common";
import { finishConnection, sourcesPath } from "@/server/connections/oauth";
import { providerId } from "@/server/connections/providers";
import { problem } from "@/server/http";
import { currentUser } from "@/server/site-access";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  try {
    const user = await currentUser(request.headers);
    if (!user) throw invalid();
    const origin = siteOrigin(),
      provider = providerId.safeParse((await params).provider);
    const query = new URL(request.url).searchParams,
      state = query.get("state");
    if (!origin || !provider.success || !state) throw unavailable();
    const result = await finishConnection(
      provider.data,
      actorForUser(user.id),
      state,
      query.has("error") ? null : query.get("code"),
      query.get("realmId"),
    );
    const url = new URL(sourcesPath(result.brain), origin);
    url.searchParams.set("tab", "connections");
    url.searchParams.set("connection", result.connected ? "success" : "error");
    return new Response(null, {
      status: 303,
      headers: {
        Location: url.toString(),
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    return problem(error);
  }
}
