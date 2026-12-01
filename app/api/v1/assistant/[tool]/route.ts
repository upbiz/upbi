import { invoke } from "@/server/assistant";
import { resourceAccess } from "@/server/auth";
import { limitedJson } from "@/server/requests";
import { json, problem } from "@/server/http";
export async function POST(
  req: Request,
  { params }: { params: Promise<{ tool: string }> },
) {
  try {
    return json(
      await invoke(
        await resourceAccess(req),
        (await params).tool,
        await limitedJson(req),
      ),
    );
  } catch (e) {
    return problem(e);
  }
}
