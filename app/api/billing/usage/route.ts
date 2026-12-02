import { currentUser } from "@/server/site-access";
import { transaction } from "@/server/db";
import { bad, invalid } from "@/server/common";
import { json, problem } from "@/server/http";
import { ownerBilling } from "@/server/billing/settings";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const user = await currentUser(request.headers);
    if (!user) throw invalid();
    const brain = new URL(request.url).searchParams.get("brain");
    if (!brain || brain.length > 180) throw bad();
    return json(await transaction((db) => ownerBilling(db, brain, user), true));
  } catch (error) {
    return problem(error);
  }
}
