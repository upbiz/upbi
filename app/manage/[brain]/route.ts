import { actorForUser } from "@/server/auth";
import { currentUser } from "@/server/site-access";
import { management, change } from "@/server/management";
import { connectCloud, synchronize, deliverRevocations } from "@/server/sync";
import { invalid } from "@/server/common";
import { sameOrigin, limitedJson } from "@/server/requests";
import { json, problem } from "@/server/http";
import { transaction } from "@/server/db";
export const dynamic = "force-dynamic";
async function handle(
  req: Request,
  { params }: { params: Promise<{ brain: string }> },
) {
  try {
    const { brain } = await params,
      user = await currentUser(req.headers);
    if (!user) throw invalid();
    const actor = actorForUser(user.id);
    if (req.method === "GET")
      return json(
        await transaction((db) => management(db, brain, actor), true),
      );
    sameOrigin(req);
    const body = await limitedJson(req);
    let result;
    if (body.action === "pair") {
      await connectCloud(brain, actor, body.code);
      result = await synchronize(brain, actor);
    } else if (body.action === "sync") result = await synchronize(brain, actor);
    else result = await transaction((db) => change(db, brain, actor, body));
    if (body.action === "unlink") await deliverRevocations(brain);
    return json({
      result,
      state: await transaction((db) => management(db, brain, actor), true),
    });
  } catch (e) {
    return problem(e);
  }
}
export { handle as GET, handle as POST };
