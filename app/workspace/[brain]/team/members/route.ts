import { invalid } from "@/server/common";
import { transaction } from "@/server/db";
import { json, problem } from "@/server/http";
import { limitedJson, sameOrigin } from "@/server/requests";
import { currentUser } from "@/server/site-access";
import { changeTeam, inviteToWorkspace, workspaceTeam } from "@/server/teams";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ brain: string }> },
) {
  try {
    sameOrigin(req);
    const user = await currentUser(req.headers);
    if (!user) throw invalid();
    const { brain } = await params;
    const body = await limitedJson(req, 4096);
    const result =
      body.action === "invite"
        ? await inviteToWorkspace(
            brain,
            user,
            body.email,
            body.role,
            body.delivery,
          )
        : await transaction((db) => changeTeam(db, brain, user, body));
    return json({
      result,
      state: await transaction((db) => workspaceTeam(db, brain, user), true),
    });
  } catch (error) {
    return problem(error);
  }
}
