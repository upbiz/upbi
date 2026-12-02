import { billingOwnerRequest, portal } from "@/server/billing/stripe";
import { json, problem } from "@/server/http";

export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const { actor, brain } = await billingOwnerRequest(req);
    return json(await portal(actor, brain));
  } catch (error) {
    return problem(error);
  }
}
