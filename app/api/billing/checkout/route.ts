import { billingOwnerRequest, checkout } from "@/server/billing/stripe";
import { json, problem } from "@/server/http";

export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const { actor, brain, plan } = await billingOwnerRequest(req);
    return json(await checkout(actor, brain, plan));
  } catch (error) {
    return problem(error);
  }
}
