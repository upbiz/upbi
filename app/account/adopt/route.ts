import { NextRequest, NextResponse } from "next/server";
import { currentUser, adoptMemberships } from "@/server/site-access";
import { transaction } from "@/server/db";
import { invalid } from "@/server/common";
import { sameOrigin } from "@/server/requests";
import { problem } from "@/server/http";
export async function POST(req: NextRequest) {
  try {
    sameOrigin(req);
    const user = await currentUser(req.headers),
      cookie = req.cookies.get("upbi_actor")?.value;
    if (!user || !cookie) throw invalid();
    await transaction((db) => adoptMemberships(db, user.id, cookie));
    const res = NextResponse.redirect(
      new URL("/workspace", process.env.UPBI_BASE_URL),
      303,
    );
    res.cookies.delete("upbi_actor");
    return res;
  } catch (e) {
    return problem(e);
  }
}
