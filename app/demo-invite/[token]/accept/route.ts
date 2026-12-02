import { siteOrigin } from "@/server/auth/settings";
import { transaction } from "@/server/db";
import { unavailable } from "@/server/common";
import { acceptDemo } from "@/server/demo-content/links";
import { problem } from "@/server/http";
import { sameOrigin } from "@/server/requests";
import { currentUser } from "@/server/site-access";

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    sameOrigin(request);
    const origin = siteOrigin();
    if (!origin) throw unavailable();
    const { token } = await context.params;
    const user = await currentUser(request.headers);
    if (!user)
      return Response.redirect(
        new URL(
          "/sign-in?returnTo=" + encodeURIComponent("/demo-invite/" + token),
          origin,
        ),
        303,
      );
    const brain = await transaction((db) =>
      acceptDemo(db, token, user, origin),
    );
    return Response.redirect(new URL("/?company=" + brain, origin), 303);
  } catch (error) {
    return problem(error);
  }
}
