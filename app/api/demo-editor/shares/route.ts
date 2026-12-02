import { z } from "zod";
import { siteOrigin } from "@/server/auth/settings";
import { bad, invalid, unavailable } from "@/server/common";
import { transaction } from "@/server/db";
import {
  activeDemoLinks,
  createDemoLink,
  revokeDemoLink,
} from "@/server/demo-content/links";
import { json, problem } from "@/server/http";
import { limitedJson, sameOrigin } from "@/server/requests";
import { currentUser } from "@/server/site-access";
import { demoId } from "@/ui/demo-schema";

const change = z.strictObject({
  demo: demoId,
  action: z.enum(["create", "revoke", "list"]),
  link: z.uuid().optional(),
  revision: z.number().int().nonnegative(),
});
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await currentUser(request.headers);
    if (!user) throw invalid();
    const input = change.safeParse(await limitedJson(request, 4096));
    if (!input.success) throw bad();
    const origin = siteOrigin();
    if (!origin) throw unavailable();
    const { demo, action, link, revision } = input.data;
    return json(
      await transaction(async (db) => {
        if (action === "revoke") {
          if (!link) throw bad();
          await revokeDemoLink(db, user, link);
        }
        const url =
          action === "create"
            ? await createDemoLink(db, user, demo, origin, revision)
            : undefined;
        return { url, links: await activeDemoLinks(db, user, demo) };
      }),
    );
  } catch (error) {
    return problem(error);
  }
}
