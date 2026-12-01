import { NextRequest, NextResponse } from "next/server";
import { transaction } from "@/server/db";
import { localDemo, originCheck } from "@/server/common";
import { demoTransport } from "@/server/demo-transport";
import { createDemo } from "@/server/demo";
import { promotions } from "@/clients/promotions";
import { problem } from "@/server/http";
export async function POST(req: NextRequest) {
  try {
    const origin = localDemo(req);
    originCheck(req);
    const kind =
      req.nextUrl.searchParams.get("business") === "juniper"
        ? "juniper"
        : "daybreak";
    const ctx = await transaction((db) => createDemo(db, origin, kind));
    if (kind === "daybreak")
      await promotions(
        origin,
        ctx.connected.promotions.token,
        demoTransport(req, origin),
      ).propose(
        ctx.order,
        10,
        {
          label: "Kitchen order sheet",
          excerpt:
            "Team Coffee Break at Market Kitchen accepts groups of 10 or more.",
        },
        "daybreak-opening-proposal",
      );
    const res = NextResponse.redirect(new URL("/", origin), 303);
    const opts = {
      httpOnly: true,
      sameSite: "strict" as const,
      maxAge: 14 * 86400,
      secure: origin.startsWith("https:"),
    };
    res.cookies.set("upbi_company", "", { ...opts, path: "/", maxAge: 0 });
    res.cookies.set("upbi_owner", ctx.ownerToken, { ...opts, path: "/" });
    for (const [name, g] of Object.entries(ctx.connected))
      res.cookies.set("upbi_" + name, g.token, {
        ...opts,
        path: "/demo/clients/" + name,
      });
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (e) {
    return problem(e);
  }
}
