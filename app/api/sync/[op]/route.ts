import { transaction } from "@/server/db";
import { acceptPair, remoteExchange, revokePeer } from "@/server/sync";
import { limitedJson } from "@/server/requests";
import { json, problem } from "@/server/http";
import { invalid, unavailable } from "@/server/common";
export async function POST(
  req: Request,
  { params }: { params: Promise<{ op: string }> },
) {
  try {
    const { op } = await params,
      body = await limitedJson(req, 4000000);
    if (op === "pair")
      return json(await transaction((db) => acceptPair(db, body)));
    if (op !== "exchange" && op !== "revoke") throw unavailable();
    const token = req.headers
      .get("authorization")
      ?.match(/^Bearer ([-\w]{43})$/)?.[1];
    if (!token) throw invalid();
    if (op === "revoke")
      return json(await transaction((db) => revokePeer(db, token, body.id)));
    return json(await transaction((db) => remoteExchange(db, token, body)));
  } catch (e) {
    return problem(e);
  }
}
