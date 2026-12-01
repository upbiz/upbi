import { NextRequest } from "next/server";
import { localDemo, unavailable } from "@/server/common";
import { json, problem } from "@/server/http";
import { promotions, PromotionsError } from "@/clients/promotions";
import { demoTransport } from "@/server/demo-transport";
import { support, SupportError } from "@/clients/support";
export const dynamic = "force-dynamic";
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ client: string }> },
) {
  try {
    const { client } = await params;
    if (client !== "promotions" && client !== "support") throw unavailable();
    const origin = localDemo(req),
      token = req.cookies.get("upbi_" + client)?.value ?? "";
    const q = req.nextUrl.searchParams,
      order = {
        offeringId: q.get("offering") ?? "",
        locationId: q.get("location") ?? "",
        guestCount: Number(q.get("guests")),
        pickupAt: q.get("pickupAt"),
      };
    return json(
      client === "promotions"
        ? await promotions(origin, token, demoTransport(req, origin)).run(order)
        : await support(origin, token, demoTransport(req, origin)).run(order),
    );
  } catch (e) {
    if (e instanceof PromotionsError || e instanceof SupportError)
      return json(
        {
          error: {
            code: e.status === 401 ? "invalid_grant" : "unavailable",
            message:
              e.status === 401 ? "Grant inactive." : "Context unavailable.",
          },
        },
        e.status,
      );
    return problem(e);
  }
}
