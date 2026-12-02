import { bad, invalid } from "@/server/common";
import {
  connectorRequestInput,
  submitConnectorRequest,
} from "@/server/connections/requests";
import { transaction } from "@/server/db";
import { json, problem } from "@/server/http";
import { limitedJson, sameOrigin } from "@/server/requests";
import { currentUser } from "@/server/site-access";

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await currentUser(request.headers);
    if (!user) throw invalid();
    const data = connectorRequestInput.safeParse(
      await limitedJson(request, 4096),
    );
    if (!data.success) throw bad();
    return json(
      await transaction((db) => submitConnectorRequest(db, user.id, data.data)),
    );
  } catch (error) {
    return problem(error);
  }
}
