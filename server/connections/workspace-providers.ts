import { load } from "cheerio";
import { z } from "zod";
import { bad, hash, HttpError } from "../common";
import type { ResourceChoice, ResourceProvider } from "./catalog";
import {
  bearer,
  notionVersion,
  salesforceInstance,
  sourceJson,
  upstream,
  type Credentials,
  type SourceItem,
} from "./providers";

export const resourceId = z.string().regex(/^[A-Za-z0-9_+=\/-]{1,270}$/);
const clean = (value: string, limit = 525) =>
  value
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, limit);
const google = "https://gmail.googleapis.com/gmail/v1/users/me";
const graphApi = "https://graph.microsoft.com/v1.0";
const graph = graphApi + "/me";
const notion = "https://api.notion.com/v1";
const slack = "https://slack.com/api";
const iso = z.iso.datetime({ offset: true });
function parsed<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw upstream();
  return result.data;
}
const notionAuth = (access: string) => ({
  headers: { ...bearer(access).headers, "Notion-Version": notionVersion },
});
const outlookAuth = (access: string) => ({
  headers: { ...bearer(access).headers, Prefer: 'IdType="ImmutableId"' },
});
const notionText = z.array(z.object({ plain_text: z.string() }));
const notionTitle = z.object({
  type: z.string(),
  title: notionText.optional(),
});
const notionPage = z.object({
  id: z.uuid(),
  object: z.literal("page"),
  url: z.url().optional(),
  properties: z.record(z.string(), notionTitle),
});
const slackChannel = z.object({
  id: z.string().regex(/^[CG][A-Z0-9]+$/),
  name: z.string(),
  is_private: z.boolean().optional(),
  is_archived: z.boolean().optional(),
});
const publicSlack = (channel: z.infer<typeof slackChannel>) =>
  channel.id.startsWith("C") &&
  channel.is_private === false &&
  !channel.is_archived;
const teamsId = z.uuid();
const teamsChannelId = z
  .string()
  .regex(/^19:[A-Za-z0-9_-]{1,140}@thread\.tacv2$/);
const teamsChannel = z.object({
  id: z.string().max(220),
  displayName: z.string(),
  membershipType: z.string(),
  isArchived: z.boolean().nullish(),
});
const standardTeamsChannel = (channel: z.infer<typeof teamsChannel>) =>
  channel.membershipType === "standard" &&
  !channel.isArchived &&
  teamsChannelId.safeParse(channel.id).success;
const graphPage = <T extends z.ZodType>(item: T) =>
  z.object({ value: z.array(item), "@odata.nextLink": z.string().optional() });
const joinedTeams = async (access: string) =>
  parsed(
    graphPage(z.object({ id: teamsId, displayName: z.string() })),
    await sourceJson(graph + "/joinedTeams", bearer(access)),
  );
const teamChannels = (teamId: string) => `${graphApi}/teams/${teamId}/channels`;
const teamsResourceId = (teamId: string, channelId: string) =>
  teamId + "/" + Buffer.from(channelId).toString("base64url");
const gmailLabelsSchema = z.object({
  labels: z.array(
    z.object({ id: resourceId, name: z.string(), type: z.string() }),
  ),
});

export async function identifyGmail(access: string) {
  const { emailAddress } = parsed(
    z.object({ emailAddress: z.email() }),
    await sourceJson(google + "/profile", bearer(access)),
  );
  return hash(emailAddress.toLowerCase());
}

const gmailLabels = async (access: string) =>
  parsed(
    gmailLabelsSchema,
    await sourceJson(google + "/labels", bearer(access)),
  ).labels.filter((label) => label.type === "user");
const pageTitle = (page: z.infer<typeof notionPage>) =>
  clean(
    Object.values(page.properties)
      .find((property) => property.type === "title")
      ?.title?.map((value) => value.plain_text)
      .join("") ?? "",
    120,
  ) || "Untitled page";

export async function sourceResources(
  provider: ResourceProvider,
  access: string,
  query: string,
): Promise<{ resources: ResourceChoice[]; more: boolean }> {
  const matches = (name: string) =>
    name.toLowerCase().includes(query.toLowerCase());
  if (provider === "notion") {
    const data = parsed(
      z.object({ results: z.array(notionPage).max(50), has_more: z.boolean() }),
      await sourceJson(notion + "/search", {
        ...notionAuth(access),
        method: "POST",
        headers: {
          ...notionAuth(access).headers,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...(query ? { query } : {}),
          page_size: 50,
          filter: { property: "object", value: "page" },
        }),
      }),
    );
    return {
      resources: data.results.map((page) => ({
        id: page.id,
        name: pageTitle(page),
      })),
      more: data.has_more,
    };
  }
  if (provider === "gmail") {
    const all = (await gmailLabels(access)).filter((label) =>
      matches(label.name),
    );
    return {
      resources: all
        .slice(0, 50)
        .map(({ id, name }) => ({ id, name: clean(name, 120) })),
      more: all.length > 50,
    };
  }
  if (provider === "outlook") {
    const data = parsed(
      z.object({
        value: z
          .array(z.object({ id: resourceId, displayName: z.string() }))
          .max(100),
        "@odata.nextLink": z.string().optional(),
      }),
      await sourceJson(
        graph + "/mailFolders?$top=100&$select=id,displayName",
        outlookAuth(access),
      ),
    );
    return {
      resources: data.value
        .filter((folder) => matches(folder.displayName))
        .map(({ id, displayName }) => ({ id, name: clean(displayName, 120) })),
      more: Boolean(data["@odata.nextLink"]),
    };
  }
  if (provider === "teams") {
    const teams = await joinedTeams(access);
    const ranked = teams.value.toSorted(
      (left, right) =>
        Number(matches(right.displayName)) - Number(matches(left.displayName)),
    );
    const results = await Promise.all(
      ranked.slice(0, 8).map(async (team) => {
        const channels = parsed(
          graphPage(teamsChannel),
          await sourceJson(
            teamChannels(team.id) +
              "?$select=id,displayName,membershipType,isArchived",
            bearer(access),
          ),
        );
        return {
          more: Boolean(channels["@odata.nextLink"]),
          resources: channels.value
            .filter(standardTeamsChannel)
            .filter((channel) =>
              matches(`${team.displayName} ${channel.displayName}`),
            )
            .map((channel) => ({
              id: teamsResourceId(team.id, channel.id),
              name: clean(`${team.displayName} / ${channel.displayName}`, 120),
            })),
        };
      }),
    );
    const resources = results.flatMap((result) => result.resources);
    return {
      resources: resources.slice(0, 100),
      more:
        resources.length > 100 ||
        ranked.length > 8 ||
        Boolean(teams["@odata.nextLink"]) ||
        results.some((result) => result.more),
    };
  }
  const resources: ResourceChoice[] = [];
  let cursor = "";
  for (let page = 0; page < 3; page++) {
    const params = new URLSearchParams({
      limit: "100",
      types: "public_channel",
      exclude_archived: "true",
      ...(cursor ? { cursor } : {}),
    });
    const data = parsed(
      z.object({
        ok: z.literal(true),
        channels: z.array(slackChannel).max(100),
        response_metadata: z
          .object({ next_cursor: z.string().max(1000).optional() })
          .optional(),
      }),
      await sourceJson(
        `${slack}/users.conversations?${params}`,
        bearer(access),
      ),
    );
    resources.push(
      ...data.channels
        .filter((channel) => publicSlack(channel) && matches(channel.name))
        .map(({ id, name }) => ({ id, name: "#" + clean(name, 119) })),
    );
    cursor = data.response_metadata?.next_cursor ?? "";
    if (!cursor || resources.length > 100) break;
  }
  return {
    resources: resources.slice(0, 100),
    more: Boolean(cursor) || resources.length > 100,
  };
}

const submitted = (
  key: string,
  title: string,
  value: string,
  excerpt = value,
  url?: string,
): SourceItem => ({
  key,
  title: clean(title, 120),
  value: clean(value),
  excerpt: clean(excerpt, 2300),
  url,
  private: true,
});
const unavailableResource = () =>
  new HttpError(
    422,
    "source_selection",
    "Choose one of the resources available to this connection.",
  );
function httpsLink(value: string | undefined, domain: string) {
  if (!value || !URL.canParse(value)) return;
  const url = new URL(value);
  if (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    (url.hostname === domain || url.hostname.endsWith("." + domain))
  )
    return url.href;
}

export async function importSelectedResource(
  provider: ResourceProvider,
  access: string,
  id: string,
): Promise<SourceItem[]> {
  if (!resourceId.safeParse(id).success) throw bad();
  const key = encodeURIComponent(id);
  if (provider === "notion") {
    if (!z.uuid().safeParse(id).success) throw bad();
    const page = parsed(
      notionPage,
      await sourceJson(`${notion}/pages/${key}`, notionAuth(access)),
    );
    if (page.id !== id) throw unavailableResource();
    const blocks = parsed(
      z.object({ results: z.array(z.record(z.string(), z.unknown())).max(50) }),
      await sourceJson(
        `${notion}/blocks/${key}/children?page_size=50`,
        notionAuth(access),
      ),
    );
    const lines = blocks.results
      .flatMap((block) => {
        if (typeof block.type !== "string" || !Object.hasOwn(block, block.type))
          return [];
        const data = z
          .object({ rich_text: notionText })
          .safeParse(block[block.type]);
        return data.success
          ? [data.data.rich_text.map((span) => span.plain_text).join("")]
          : [];
      })
      .map((line) => clean(line))
      .filter(Boolean);
    if (!lines.length) return [];
    return [
      submitted(
        `page:${id}`,
        pageTitle(page),
        lines.join("\n"),
        lines.join("\n"),
        httpsLink(page.url, "notion.so"),
      ),
    ];
  }
  if (provider === "gmail") {
    if (!(await gmailLabels(access)).some((label) => label.id === id))
      throw unavailableResource();
    const messages = parsed(
      z.object({
        messages: z
          .array(z.object({ id: resourceId }))
          .max(10)
          .optional(),
      }),
      await sourceJson(
        `${google}/messages?maxResults=10&labelIds=${key}`,
        bearer(access),
      ),
    );
    return Promise.all(
      (messages.messages ?? []).map(async ({ id: messageId }) => {
        const message = parsed(
          z.object({
            id: resourceId,
            labelIds: z.array(resourceId),
            internalDate: z.coerce
              .number()
              .int()
              .nonnegative()
              .max(8640000000000000),
            payload: z.object({
              headers: z.array(
                z.object({ name: z.string(), value: z.string() }),
              ),
            }),
          }),
          await sourceJson(
            `${google}/messages/${encodeURIComponent(messageId)}?format=metadata&metadataHeaders=Subject`,
            bearer(access),
          ),
        );
        if (message.id !== messageId || !message.labelIds.includes(id))
          throw unavailableResource();
        const subject =
          clean(
            message.payload.headers.find(
              ({ name }) => name.toLowerCase() === "subject",
            )?.value ?? "",
            450,
          ) || "Message without a subject";
        return submitted(
          `message:${messageId}`,
          subject,
          `${new Date(message.internalDate).toISOString().slice(0, 10)} · ${subject}`,
        );
      }),
    );
  }
  if (provider === "outlook") {
    if (id.length < 10) throw bad();
    const auth = outlookAuth(access);
    const folder = parsed(
      z.object({ id: resourceId }),
      await sourceJson(`${graph}/mailFolders/${key}?$select=id`, auth),
    );
    if (folder.id !== id) throw unavailableResource();
    const data = parsed(
      z.object({
        value: z
          .array(
            z.object({
              id: resourceId,
              subject: z.string().nullish(),
              receivedDateTime: iso,
              webLink: z.string().optional(),
            }),
          )
          .max(10),
      }),
      await sourceJson(
        `${graph}/mailFolders/${key}/messages?$top=10&$select=id,subject,receivedDateTime,webLink&$orderby=receivedDateTime%20desc`,
        auth,
      ),
    );
    return data.value.map((message) => {
      const subject =
        clean(message.subject ?? "", 450) || "Message without a subject";
      return submitted(
        `message:${message.id}`,
        subject,
        `${message.receivedDateTime.slice(0, 10)} · ${subject}`,
        undefined,
        httpsLink(message.webLink, "outlook.com") ??
          httpsLink(message.webLink, "office.com"),
      );
    });
  }
  if (provider === "teams") {
    const [teamId, encoded] = id.split("/");
    if (!teamsId.safeParse(teamId).success || !encoded) throw bad();
    const channelId = Buffer.from(encoded, "base64url").toString("utf8");
    if (
      !teamsChannelId.safeParse(channelId).success ||
      teamsResourceId(teamId, channelId) !== id
    )
      throw bad();

    const teams = await joinedTeams(access);
    if (!teams.value.some((team) => team.id === teamId))
      throw unavailableResource();
    const base = `${teamChannels(teamId)}/${encodeURIComponent(channelId)}`;
    const auth = bearer(access);
    const channel = parsed(teamsChannel, await sourceJson(base, auth));
    if (channel.id !== channelId || !standardTeamsChannel(channel))
      throw unavailableResource();
    const messages = parsed(
      graphPage(
        z.object({
          id: z.string().regex(/^\d{1,25}$/),
          createdDateTime: iso,
          messageType: z.string(),
          deletedDateTime: iso.nullish(),
          from: z
            .object({ user: z.object({ id: z.string() }).nullish() })
            .nullish(),
          body: z.object({
            contentType: z.enum(["text", "html"]),
            content: z.string(),
          }),
          webUrl: z.string().nullish(),
        }),
      ),
      await sourceJson(base + "/messages?$top=15", auth),
    );
    return messages.value.slice(0, 15).flatMap((message) => {
      if (
        message.messageType !== "message" ||
        message.deletedDateTime ||
        !message.from?.user
      )
        return [];
      let content = message.body.content;
      if (message.body.contentType === "html") {
        const html = load(content);
        html("script, style, attachment").remove();
        content = html.root().text();
      }
      const excerpt = clean(content, 2300);
      return excerpt
        ? [
            submitted(
              `channel:${id}:${message.id}`,
              `${channel.displayName} · ${message.createdDateTime.slice(0, 10)}`,
              excerpt,
              excerpt,
              httpsLink(message.webUrl ?? undefined, "teams.microsoft.com"),
            ),
          ]
        : [];
    });
  }
  if (!/^C[A-Z0-9]+$/.test(id)) throw bad();
  const info = parsed(
    z.object({ ok: z.literal(true), channel: slackChannel }),
    await sourceJson(
      `${slack}/conversations.info?channel=${key}`,
      bearer(access),
    ),
  );
  if (info.channel.id !== id || !publicSlack(info.channel))
    throw unavailableResource();
  // Slack's bot history permission is limited to channels the bot has joined.
  const timeline = parsed(
    z.object({
      ok: z.literal(true),
      messages: z
        .array(
          z.object({
            ts: z.string().regex(/^\d{1,12}\.\d{1,9}$/),
            text: z.string().optional(),
            subtype: z.string().optional(),
            bot_id: z.string().optional(),
          }),
        )
        .max(15),
    }),
    await sourceJson(
      `${slack}/conversations.history?channel=${key}&limit=15`,
      bearer(access),
    ),
  );
  return timeline.messages
    .filter(
      (message) =>
        !message.subtype && !message.bot_id && clean(message.text ?? ""),
    )
    .map(({ ts, text }) => {
      const day = new Date(Number(ts) * 1000).toISOString().slice(0, 10);
      return submitted(
        `channel:${id}:${ts}`,
        `#${info.channel.name} · ${day}`,
        text!,
        text,
        `https://app.slack.com/archives/${id}/p${ts.replace(".", "")}`,
      );
    });
}

export async function salesforceOutcomes(
  tokens: Credentials,
): Promise<SourceItem[]> {
  const host = salesforceInstance(tokens.instance);
  if (!host) throw upstream();
  const query = new URLSearchParams({
    q: "SELECT Id,Name,IsWon,IsClosed,StageName,CloseDate FROM Opportunity WHERE IsClosed = true ORDER BY CloseDate DESC LIMIT 20",
  });
  const result = parsed(
    z.object({
      records: z
        .array(
          z.object({
            Id: z.string().regex(/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/),
            Name: z.string(),
            IsWon: z.boolean(),
            IsClosed: z.literal(true),
            StageName: z.string(),
            CloseDate: z.iso.date(),
          }),
        )
        .max(20),
    }),
    await sourceJson(
      `${host}/services/data/v65.0/query?${query}`,
      bearer(tokens.access),
    ),
  );
  return result.records.map((row) =>
    submitted(
      `opportunity:${row.Id}`,
      `Opportunity outcome · ${row.Name}`,
      `${row.IsWon ? "Closed won" : "Closed lost"} · ${row.CloseDate} · ${row.StageName}`,
      undefined,
      `${host}/lightning/r/Opportunity/${row.Id}/view`,
    ),
  );
}
