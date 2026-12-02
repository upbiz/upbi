import { currentUser } from "@/server/site-access";
import { transaction } from "@/server/db";
import { invalid } from "@/server/common";
import { json, problem } from "@/server/http";
import { limitedJson, sameOrigin } from "@/server/requests";
import {
  billingSettings,
  updateBillingSettings,
} from "@/server/billing/settings";

export const dynamic = "force-dynamic";
async function handle(request: Request) {
  try {
    if (request.method === "POST") sameOrigin(request);
    const user = await currentUser(request.headers);
    if (!user) throw invalid();
    const body =
      request.method === "POST" ? await limitedJson(request, 10000) : undefined;
    return json(
      await transaction((db) =>
        body === undefined
          ? billingSettings(db, user)
          : updateBillingSettings(db, user, body),
      ),
    );
  } catch (error) {
    return problem(error);
  }
}
export { handle as GET, handle as POST };
