import { transaction } from "@/server/db";
import { changeDemo } from "@/server/demo-content";
import { invalid } from "@/server/common";
import { json, problem } from "@/server/http";
import { limitedJson, sameOrigin } from "@/server/requests";
import { currentUser } from "@/server/site-access";

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await currentUser(request.headers);
    if (!user) throw invalid();
    const body = await limitedJson(request, 1024 * 1024);
    return json({
      items: await transaction((db) => changeDemo(db, user, body)),
    });
  } catch (error) {
    return problem(error);
  }
}
