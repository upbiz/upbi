import { z } from "zod";
import { actorForUser } from "@/server/auth/settings";
import { bad, invalid, unavailable } from "@/server/common";
import { importSource } from "@/server/connections/import";
import {
  beginConnection,
  connectionToken,
  disconnectSource,
} from "@/server/connections/oauth";
import {
  connectorConfig,
  driveMimeTypes,
  providerId,
} from "@/server/connections/providers";
import { transaction } from "@/server/db";
import { json, problem } from "@/server/http";
import { limitedJson, sameOrigin } from "@/server/requests";
import { currentUser } from "@/server/site-access";

const input = z.strictObject({
  brain: z.uuid(),
  action: z.enum(["connect", "picker", "import", "disconnect"]),
  files: z
    .array(z.string().regex(/^[A-Za-z0-9_-]{6,200}$/))
    .min(1)
    .max(10)
    .optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  try {
    sameOrigin(request);
    const user = await currentUser(request.headers);
    if (!user) throw invalid();
    const provider = providerId.safeParse((await params).provider);
    const parsed = input.safeParse(await limitedJson(request, 4096));
    if (!provider.success || !parsed.success) throw bad();
    const source = provider.data,
      { brain, action, files } = parsed.data,
      actor = actorForUser(user.id);
    if (action === "connect")
      return json({
        url: await transaction((db) =>
          beginConnection(db, brain, actor, source),
        ),
      });
    if (action === "disconnect") {
      await transaction((db) => disconnectSource(db, brain, actor, source));
      return json({ disconnected: true });
    }
    if (action === "picker") {
      const config = connectorConfig(source);
      if (source !== "drive" || !config) throw unavailable();
      const { tokens } = await transaction((db) =>
        connectionToken(db, brain, actor, source),
      );
      return json({
        access: tokens.access,
        key: config.browserKey,
        appId: config.appId,
        mimeTypes: driveMimeTypes.join(","),
      });
    }
    if ((source === "drive") !== Boolean(files?.length)) throw bad();
    return json(await importSource(brain, actor, source, files ?? []));
  } catch (error) {
    return problem(error);
  }
}
