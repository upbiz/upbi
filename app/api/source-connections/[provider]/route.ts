import { z } from "zod";
import { actorForUser } from "@/server/auth/settings";
import { bad, invalid, unavailable } from "@/server/common";
import { importSource } from "@/server/connections/import";
import {
  beginConnection,
  connectionToken,
  connectStripe,
  disconnectSource,
} from "@/server/connections/oauth";
import {
  connectorConfig,
  driveMimeTypes,
  hubspotId,
  hubspotSegments,
  providerId,
} from "@/server/connections/providers";
import { reportMonth, restrictedStripeKey } from "@/server/connections/finance";
import {
  scheduleCadence,
  scheduleSelection,
} from "@/server/connections/schedule-config";
import {
  changeImportSchedule,
  saveImportSchedule,
} from "@/server/connections/schedules";
import { transaction } from "@/server/db";
import { json, problem } from "@/server/http";
import { limitedJson, sameOrigin } from "@/server/requests";
import { currentUser } from "@/server/site-access";
import {
  resourceImports,
  resourceProviders,
  type ResourceProvider,
} from "@/server/connections/catalog";
import {
  resourceId,
  sourceResources,
} from "@/server/connections/workspace-providers";

const brainId = z.uuid();
const files = z
  .array(z.string().regex(/^[A-Za-z0-9_-]{6,200}$/))
  .min(1)
  .max(10);
const input = z.discriminatedUnion("action", [
  z.strictObject({
    brain: brainId,
    action: z.enum(["connect", "connect-segments", "picker", "disconnect"]),
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("segments"),
    query: z.string().trim().max(120),
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("import-segment"),
    segmentId: hubspotId,
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("import"),
    files: files.optional(),
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("connect-stripe"),
    key: restrictedStripeKey,
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("import-policies"),
    files,
    targets: z.array(brainId).max(2),
  }),
  z.strictObject({
    brain: brainId,
    action: z.enum(["import-deal-outcomes", "import-subscription-outcomes"]),
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("resources"),
    query: z.string().trim().max(120),
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("import-resource"),
    kind: z.enum([
      "notion-pages",
      "gmail-label",
      "outlook-folder",
      "slack-channel",
      "teams-channel",
    ]),
    resourceId,
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("import-opportunity-outcomes"),
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("import-profit-loss"),
    month: reportMonth,
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("save-schedule"),
    selection: scheduleSelection,
    cadence: scheduleCadence,
  }),
  z.strictObject({
    brain: brainId,
    action: z.literal("change-schedule"),
    schedule: z.uuid(),
    change: z.enum(["pause", "resume", "remove"]),
  }),
]);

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
      operation = parsed.data,
      { brain, action } = operation,
      actor = actorForUser(user.id);
    if (
      action === "connect-segments" ||
      action === "segments" ||
      action === "import-segment"
    ) {
      if (source !== "hubspot") throw bad();
    }
    if (action === "connect" || action === "connect-segments")
      return json({
        url: await transaction((db) =>
          beginConnection(
            db,
            brain,
            actor,
            source,
            action === "connect-segments",
          ),
        ),
      });
    if (action === "disconnect") {
      await transaction((db) => disconnectSource(db, brain, actor, source));
      return json({ disconnected: true });
    }
    if (operation.action === "save-schedule") {
      await transaction((db) =>
        saveImportSchedule(
          db,
          brain,
          actor,
          source,
          operation.selection,
          operation.cadence,
        ),
      );
      return json({ saved: true });
    }
    if (operation.action === "change-schedule") {
      await transaction((db) =>
        changeImportSchedule(
          db,
          brain,
          actor,
          source,
          operation.schedule,
          operation.change,
        ),
      );
      return json({ saved: true });
    }
    if (operation.action === "connect-stripe") {
      if (source !== "stripe") throw bad();
      await transaction((db) => connectStripe(db, brain, actor, operation.key));
      return json({ connected: true });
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
    if (operation.action === "segments") {
      const { tokens } = await transaction((db) =>
        connectionToken(db, brain, actor, source),
      );
      return json(await hubspotSegments(tokens.access, operation.query));
    }
    if (operation.action === "resources") {
      if (!resourceProviders.some((provider) => provider === source))
        throw bad();
      const { tokens } = await transaction((db) =>
        connectionToken(db, brain, actor, source),
      );
      return json(
        await sourceResources(
          source as ResourceProvider,
          tokens.access,
          operation.query,
        ),
      );
    }
    if (operation.action === "import-resource") {
      if (resourceImports[operation.kind].provider !== source) throw bad();
      return json(
        await importSource(brain, actor, source, [], undefined, {
          kind: operation.kind,
          resourceId: operation.resourceId,
        }),
      );
    }
    if (operation.action === "import-opportunity-outcomes")
      return json(
        await importSource(brain, actor, source, [], undefined, {
          kind: "salesforce-outcomes",
        }),
      );
    if (operation.action === "import-segment")
      return json(
        await importSource(brain, actor, source, [], operation.segmentId),
      );
    if (operation.action === "import-policies")
      return json(
        await importSource(brain, actor, source, operation.files, undefined, {
          kind: "drive-policies",
          targets: operation.targets,
        }),
      );
    if (operation.action === "import-deal-outcomes")
      return json(
        await importSource(brain, actor, source, [], undefined, {
          kind: "hubspot-outcomes",
        }),
      );
    if (operation.action === "import-subscription-outcomes")
      return json(
        await importSource(brain, actor, source, [], undefined, {
          kind: "stripe-outcomes",
        }),
      );
    if (operation.action === "import-profit-loss")
      return json(
        await importSource(brain, actor, source, [], undefined, {
          kind: "quickbooks-profit-loss",
          month: operation.month,
        }),
      );
    if (
      operation.action !== "import" ||
      (source !== "drive" && source !== "hubspot") ||
      (source === "drive") !== Boolean(operation.files?.length)
    )
      throw bad();
    return json(
      await importSource(brain, actor, source, operation.files ?? []),
    );
  } catch (error) {
    return problem(error);
  }
}
