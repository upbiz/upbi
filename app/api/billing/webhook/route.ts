import { stripeWebhook } from "@/server/billing/stripe";
import { json, problem } from "@/server/http";

export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    return json(await stripeWebhook(req));
  } catch (error) {
    return problem(error);
  }
}
