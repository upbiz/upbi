import { type NextRequest } from "next/server";
import { transaction, lockBrain } from "@/server/db";
import { bad, forbidden, hash, unavailable } from "@/server/common";
import { actorForUser } from "@/server/auth/settings";
import { owner } from "@/server/permissions";
import { currentUser, requireOwner } from "@/server/site-access";
import { json, problem, input } from "@/server/http";
import { marketRead } from "@/server/market-context/read";
import { manageMarket } from "@/server/market-context/manage";

export const dynamic = "force-dynamic";
type Route = { params: Promise<{ operation: string }> };
export async function GET(req: NextRequest, { params }: Route) {
  try {
    const { operation } = await params;
    const token =
      req.headers
        .get("authorization")
        ?.match(/^Bearer ([\w-]{32,160})$/i)?.[1] ?? "";
    return json(
      await transaction((db) =>
        marketRead(db, operation, req.nextUrl.searchParams, token),
      ),
    );
  } catch (error) {
    return problem(error);
  }
}
export async function POST(req: NextRequest, { params }: Route) {
  try {
    if ((await params).operation !== "owner") throw unavailable();
    const expected = process.env.UPBI_BASE_URL;
    if (!expected || req.headers.get("origin") !== new URL(expected).origin)
      throw forbidden();
    const brain = req.nextUrl.searchParams.get("businessId");
    if (!brain) throw bad();
    const legacy = req.cookies.get("upbi_owner")?.value;
    const user = await currentUser(req.headers);
    const body = await input(req);
    return json(
      await transaction(async (db) => {
        await lockBrain(db, brain);
        let actor: string;
        if (user?.emailVerified) {
          await requireOwner(db, brain, actorForUser(user.id));
          actor = "user:" + user.id;
        } else {
          if (!legacy) throw forbidden();
          const identity = await owner(db, legacy);
          if (identity.id !== brain) throw unavailable();
          const managed = await db.query(
            "SELECT 1 FROM website_brains WHERE brain=$1 UNION ALL SELECT 1 FROM site_workspace_status WHERE brain=$1 AND suspended",
            [brain],
          );
          if (managed.rowCount) throw forbidden();
          actor = "owner:" + hash(legacy);
        }
        return manageMarket(db, brain, actor, body);
      }),
    );
  } catch (error) {
    return problem(error);
  }
}
