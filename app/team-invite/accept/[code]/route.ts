import { siteOrigin } from "@/server/auth/settings";
import { invalid, unavailable } from "@/server/common";
import { transaction } from "@/server/db";
import { problem } from "@/server/http";
import { sameOrigin } from "@/server/requests";
import { currentUser } from "@/server/site-access";
import { acceptTeamInvitation } from "@/server/teams";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  try {
    sameOrigin(req);
    const origin = siteOrigin();
    if (!origin) throw unavailable();
    const user = await currentUser(req.headers);
    if (!user) throw invalid();
    const { code } = await params;
    const brain = await transaction((db) =>
      acceptTeamInvitation(db, user, code),
    );
    return Response.redirect(
      new URL("/?company=" + encodeURIComponent(brain), origin),
      303,
    );
  } catch (error) {
    return problem(error);
  }
}
