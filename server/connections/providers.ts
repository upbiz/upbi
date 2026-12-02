import { z } from "zod";
import { AsyncLocalStorage } from "node:async_hooks";
import { bad, HttpError } from "../common";
import { connectorCatalog } from "./catalog";
export const providerId = z.enum(
  Object.keys(connectorCatalog) as [
    keyof typeof connectorCatalog,
    ...(keyof typeof connectorCatalog)[],
  ],
);
export type Provider = z.infer<typeof providerId>;
const fileScope = "https://www.googleapis.com/auth/drive.file";
const hubScopes = [
  "oauth",
  "crm.objects.companies.read",
  "crm.objects.deals.read",
];
export const hubspotSegmentScope = "crm.lists.read";
export const gmailScope = "https://www.googleapis.com/auth/gmail.metadata";
export const outlookScope = "https://graph.microsoft.com/Mail.ReadBasic";
export const teamsScopes = [
  "Team.ReadBasic.All",
  "Channel.ReadBasic.All",
  "ChannelMessage.Read.All",
];
export const slackSourceScopes = ["channels:read", "channels:history"];
export function connectorConfig(provider: Provider) {
  if (provider === "stripe") return;
  const drive = provider === "drive";
  const salesforce =
    process.env.SALESFORCE_ENVIRONMENT === "sandbox"
      ? "https://test.salesforce.com"
      : "https://login.salesforce.com";
  const microsoft = "https://login.microsoftonline.com/common/oauth2/v2.0";
  const auth = {
    drive: [
      "GOOGLE_DRIVE",
      "https://accounts.google.com/o/oauth2/v2/auth",
      "https://oauth2.googleapis.com/token",
      fileScope,
    ],
    hubspot: [
      "HUBSPOT",
      "https://app.hubspot.com/oauth/authorize",
      "https://api.hubapi.com/oauth/2026-03/token",
      hubScopes.join(" "),
    ],
    quickbooks: [
      "QUICKBOOKS",
      "https://appcenter.intuit.com/connect/oauth2",
      "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",
      "com.intuit.quickbooks.accounting",
    ],
    notion: [
      "NOTION",
      "https://api.notion.com/v1/oauth/authorize",
      "https://api.notion.com/v1/oauth/token",
      "",
    ],
    gmail: [
      "GMAIL",
      "https://accounts.google.com/o/oauth2/v2/auth",
      "https://oauth2.googleapis.com/token",
      gmailScope,
    ],
    outlook: [
      "OUTLOOK",
      microsoft + "/authorize",
      microsoft + "/token",
      outlookScope + " offline_access",
    ],
    salesforce: [
      "SALESFORCE",
      salesforce + "/services/oauth2/authorize",
      salesforce + "/services/oauth2/token",
      "api refresh_token",
    ],
    slack: [
      "SLACK_SOURCE",
      "https://slack.com/oauth/v2/authorize",
      "https://slack.com/api/oauth.v2.access",
      slackSourceScopes.join(","),
    ],
    teams: [
      "TEAMS_SOURCE",
      "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize",
      "https://login.microsoftonline.com/organizations/oauth2/v2.0/token",
      [
        ...teamsScopes.map((scope) => `https://graph.microsoft.com/${scope}`),
        "offline_access",
      ].join(" "),
    ],
  } as const;
  const [prefix, authority, token, scope] = auth[provider];
  const clientId = process.env[prefix + "_CLIENT_ID"];
  const secret = process.env[prefix + "_CLIENT_SECRET"];
  if (!clientId || !secret) return;
  const browserKey = process.env.GOOGLE_DRIVE_PICKER_KEY,
    appId = process.env.GOOGLE_DRIVE_APP_ID;
  if (drive && (!browserKey || !appId)) return;
  return {
    clientId,
    secret,
    browserKey,
    appId,
    authority,
    token,
    scope,
  };
}
export const upstream = (status?: number) =>
  new HttpError(
    status === 401 || status === 403 ? 409 : 502,
    "source_unavailable",
    status === 401 || status === 403
      ? "The provider denied access. Check the connection and selected resources."
      : "The source is temporarily unavailable.",
  );
export async function readBounded(response: Response, max = 524288) {
  if (!response.ok) throw upstream(response.status);
  const reader = response.body?.getReader();
  if (!reader) throw upstream();
  const chunks: Uint8Array[] = [];
  let count = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) return Buffer.concat(chunks).toString("utf8");
      count += result.value.byteLength;
      if (count > max)
        throw new HttpError(
          413,
          "source_size",
          "The selected source is too large to import.",
        );
      chunks.push(result.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export const sourceDeadline = new AsyncLocalStorage<AbortSignal>();
async function request(url: string, init: RequestInit) {
  const deadline = sourceDeadline.getStore();
  const timeout = AbortSignal.timeout(12000);
  try {
    return await fetch(url, {
      ...init,
      cache: "no-store",
      redirect: "error",
      signal: deadline ? AbortSignal.any([deadline, timeout]) : timeout,
    });
  } catch {
    throw upstream();
  }
}
export async function sourceJson(
  url: string,
  init: RequestInit,
): Promise<unknown> {
  return readJson(await request(url, init));
}
const json = sourceJson;
async function readJson(response: Response): Promise<unknown> {
  try {
    return JSON.parse(await readBounded(response));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw upstream();
  }
}
export const bearer = (token: string) => ({
  headers: { Authorization: "Bearer " + token, Accept: "application/json" },
});
export type Credentials = {
  access: string;
  refresh: string;
  expires: number;
  account?: string;
  sandbox?: boolean;
  instance?: string;
};
export const notionVersion = "2025-09-03";
export function salesforceInstance(value?: string) {
  if (!value) return;
  const parsed = URL.parse(value);
  if (
    parsed?.protocol === "https:" &&
    !parsed.port &&
    !parsed.username &&
    !parsed.password &&
    parsed.pathname === "/" &&
    !parsed.search &&
    !parsed.hash &&
    /^(?:[a-z0-9-]+\.)+salesforce\.com$/.test(parsed.hostname)
  )
    return parsed.origin;
}
const tokenSchema = z.object({
  access_token: z.string().min(1).max(12000),
  refresh_token: z.string().min(1).max(12000).optional(),
  expires_in: z.coerce.number().int().positive().max(86400).nullish(),
  hub_id: z.union([z.string(), z.number()]).optional(),
  scope: z.string().optional(),
  ok: z.boolean().optional(),
  team: z.object({ id: z.string().regex(/^T[A-Z0-9]+$/) }).nullish(),
  workspace_id: z.uuid().optional(),
  instance_url: z.string().optional(),
  id: z.string().optional(),
});
export async function exchange(
  provider: Provider,
  values: Record<string, string>,
  prior?: Credentials,
): Promise<Credentials> {
  const credentials = connectorConfig(provider);
  if (!credentials)
    throw new HttpError(
      503,
      "source_setup",
      "Configure this provider before connecting.",
    );
  const basic = provider === "quickbooks" || provider === "notion";
  const notion = provider === "notion";
  const headers: Record<string, string> = {
    "Content-Type": notion
      ? "application/json"
      : "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  if (basic)
    headers.Authorization =
      "Basic " +
      Buffer.from(credentials.clientId + ":" + credentials.secret).toString(
        "base64",
      );
  const body = {
    ...(basic
      ? {}
      : { client_id: credentials.clientId, client_secret: credentials.secret }),
    ...values,
  };
  if (notion) headers["Notion-Version"] = notionVersion;
  const payload = await json(credentials.token, {
    method: "POST",
    headers,
    body: notion ? JSON.stringify(body) : new URLSearchParams(body),
  });
  const parsed = tokenSchema.safeParse(payload);
  if (!parsed.success) throw upstream();
  const token = parsed.data;
  if (
    !token.expires_in &&
    !["notion", "slack", "salesforce"].includes(provider)
  )
    throw upstream();
  if (provider === "notion" && !(token.workspace_id ?? prior?.account))
    throw upstream();
  if (
    provider === "slack" &&
    (token.ok !== true || !(token.team?.id ?? prior?.account))
  )
    throw upstream();
  if (token.scope && provider === "drive" && token.scope.trim() !== fileScope)
    throw new HttpError(
      403,
      "source_scope",
      "Authorize the dedicated Drive file permission to continue.",
    );
  if (provider === "gmail" && token.scope && token.scope.trim() !== gmailScope)
    throw new HttpError(
      403,
      "source_scope",
      "Authorize the dedicated Gmail metadata permission to continue.",
    );
  if (
    provider === "outlook" &&
    token.scope &&
    !token.scope
      .split(" ")
      .some((scope) => scope === outlookScope || scope === "Mail.ReadBasic")
  )
    throw upstream(403);
  if (provider === "teams") {
    const granted = new Set(
      token.scope
        ?.split(/\s+/)
        .map((scope) =>
          scope.replace(/^https:\/\/graph\.microsoft\.com\//, ""),
        ),
    );
    if (teamsScopes.some((scope) => !granted.has(scope))) throw upstream(403);
  }
  const refresh = token.refresh_token ?? prior?.refresh ?? "";
  const persistent = (notion || provider === "slack") && !token.expires_in;
  if (!refresh && !persistent)
    throw new HttpError(
      409,
      "source_refresh",
      "Reconnect and grant continuing access to the source.",
    );
  const instance =
    provider === "salesforce"
      ? salesforceInstance(token.instance_url ?? prior?.instance)
      : undefined;
  if (provider === "salesforce" && !instance) throw upstream();
  const org =
    provider === "salesforce" && token.id && URL.canParse(token.id)
      ? new URL(token.id).pathname.match(/^\/id\/([A-Za-z0-9]{15,18})\//)?.[1]
      : undefined;
  return {
    access: token.access_token,
    refresh,
    expires: persistent
      ? Number.MAX_SAFE_INTEGER
      : Date.now() + (token.expires_in ?? 1800) * 1000,
    account:
      token.workspace_id ??
      token.team?.id ??
      org ??
      (token.hub_id === undefined ? prior?.account : String(token.hub_id)) ??
      instance,
    sandbox: prior?.sandbox,
    instance,
  };
}
export type SourceItem = {
  key: string;
  title: string;
  value: string;
  excerpt: string;
  url?: string;
  related?: string[];
  targetIds?: string[];
  edgeLabel?: string;
  private?: boolean;
  kind?: "ICP";
};
const clean = (s: string, max: number) =>
  s
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, max);
const driveId = z.string().regex(/^[A-Za-z0-9_-]{6,200}$/);
const driveMeta = z.object({
  id: driveId,
  name: z.string(),
  mimeType: z.string(),
  trashed: z.boolean().optional(),
});
export const driveMimeTypes = [
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.spreadsheet",
  "text/plain",
  "text/markdown",
  "text/csv",
];
export async function driveItem(
  access: string,
  file: string,
): Promise<SourceItem> {
  if (!driveId.safeParse(file).success) throw bad();
  const base =
    "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(file);
  const meta = driveMeta.safeParse(
    await json(
      base + "?fields=id,name,mimeType,trashed&supportsAllDrives=true",
      bearer(access),
    ),
  );
  if (
    !meta.success ||
    meta.data.trashed ||
    !driveMimeTypes.includes(meta.data.mimeType)
  )
    throw new HttpError(
      422,
      "source_file_type",
      "Choose a Google Doc, Sheet, text, Markdown, or CSV file.",
    );
  const mime = meta.data.mimeType;
  const url =
    mime === "application/vnd.google-apps.document"
      ? base + "/export?mimeType=text%2Fplain"
      : mime === "application/vnd.google-apps.spreadsheet"
        ? base + "/export?mimeType=text%2Fcsv"
        : base + "?alt=media&supportsAllDrives=true";
  const excerpt = clean(
    await readBounded(await request(url, bearer(access))),
    2300,
  );
  if (!excerpt)
    throw new HttpError(
      422,
      "source_file_empty",
      "The selected file has no importable text.",
    );
  return {
    key: file,
    title: clean(meta.data.name, 120) || "Drive file",
    value: clean(excerpt, 550),
    excerpt,
    url: "https://drive.google.com/open?id=" + file,
  };
}

export async function drivePolicy(
  access: string,
  file: string,
  targetIds: string[],
) {
  const doc = await driveItem(access, file);
  const paragraphs = doc.excerpt.split(/\r?\n/).map((line) => line.trim());
  const relevant = paragraphs.filter(
    (line) =>
      line.length <= 500 &&
      /\b(policies|policy|eligib\w*|pickup|pick-up|cutoff|refund\w*|escalat\w*|procedure\w*|step\s+\d|must|required|before|after)\b/i.test(
        line,
      ),
  );
  const quote = relevant.find(
    (line) => line.length >= 30 && /[.!?]$/.test(line),
  );
  return {
    ...doc,
    key: "policy:" + file,
    title: clean("Policy or SOP · " + doc.title, 120),
    value: quote
      ? `Document excerpt: ${quote}`
      : "Review this document for applicable policies and procedures.",
    targetIds,
    edgeLabel: "Policy or SOP for",
    private: true,
  } satisfies SourceItem;
}
export const hubspotId = z.string().regex(/^\d{1,30}$/);
const hubspotNumericId = z
  .union([hubspotId, z.number().int().nonnegative()])
  .transform(String);
const hubCompany = "0-2";
const hubListBase = "https://api.hubapi.com/crm/lists/2026-09";
const companyProperties = ["name", "domain", "industry", "city"];
const crmRecord = z.object({
  id: hubspotId,
  properties: z.record(z.string(), z.string().nullable()),
  associations: z
    .object({
      companies: z
        .object({ results: z.array(z.object({ id: hubspotId })) })
        .optional(),
    })
    .optional(),
});
const crmList = z.object({ results: z.array(crmRecord).max(50) });

function hubspotRecord(
  item: z.infer<typeof crmRecord>,
  company: boolean,
  account?: string,
): SourceItem {
  const p = item.properties;
  const title =
    clean((company ? p.name : p.dealname) ?? "", 115) ||
    (company ? "HubSpot company" : "HubSpot deal");
  const detail = company
    ? [p.domain, p.industry, p.city]
    : [p.dealstage, p.closedate?.slice(0, 10)];
  const value = clean([title, ...detail.filter(Boolean)].join(" · "), 550);
  return {
    key: (company ? "company:" : "deal:") + item.id,
    title,
    value,
    excerpt: value,
    url:
      account && hubspotId.safeParse(account).success
        ? `https://app.hubspot.com/contacts/${account}/record/${company ? hubCompany : "0-3"}/${item.id}`
        : undefined,
    related: item.associations?.companies?.results.map(
      (c) => "company:" + c.id,
    ),
  };
}
export async function hubspotItems(tokens: Credentials) {
  const base = "https://api.hubapi.com/crm/v3/objects/";
  const paths = {
    companies: "companies?limit=50&properties=" + companyProperties.join(","),
    deals:
      "deals?limit=50&properties=dealname,dealstage,closedate&associations=companies",
  } as const;
  const results = await Promise.all(
    (["companies", "deals"] as const).map(async (type) => {
      const parsed = crmList.safeParse(
        await json(base + paths[type], bearer(tokens.access)),
      );
      if (!parsed.success) throw upstream();
      return parsed.data.results.map((item) =>
        hubspotRecord(item, type === "companies", tokens.account),
      );
    }),
  );
  return results.flat();
}

export async function hubspotDealOutcomes(tokens: Credentials) {
  const base = "https://api.hubapi.com/crm/objects/2026-09/deals";
  const properties = [
    "dealname",
    "closedate",
    "hs_is_closed_won",
    "hs_is_closed_lost",
    "closed_won_reason",
    "closed_lost_reason",
  ];
  const found = crmList.safeParse(
    await json(base + "/search", {
      method: "POST",
      headers: {
        ...bearer(tokens.access).headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        filterGroups: ["hs_is_closed_won", "hs_is_closed_lost"].map(
          (propertyName) => ({
            filters: [{ propertyName, operator: "EQ", value: "true" }],
          }),
        ),
        sorts: [{ propertyName: "closedate", direction: "DESCENDING" }],
        properties: ["dealname"],
        limit: 20,
      }),
    }),
  );
  if (!found.success) throw upstream();
  const rows = await Promise.all(
    found.data.results.map(async ({ id }) => {
      const query = new URLSearchParams({
        properties: properties.join(","),
        associations: "companies",
      });
      const detail = crmRecord.safeParse(
        await json(`${base}/${id}?${query}`, bearer(tokens.access)),
      );
      if (!detail.success || detail.data.id !== id) throw upstream();
      const p = detail.data.properties;
      const won = p.hs_is_closed_won === "true",
        lost = p.hs_is_closed_lost === "true";
      const deal = hubspotRecord(detail.data, false, tokens.account);
      const reason = won ? p.closed_won_reason : p.closed_lost_reason;
      const value = clean(
        [
          won === lost
            ? "No verified closed outcome"
            : won
              ? "Closed won"
              : "Closed lost",
          p.closedate?.slice(0, 10),
          won !== lost && reason
            ? `Recorded reason: ${clean(reason, 380)}`
            : "",
        ]
          .filter(Boolean)
          .join(" · "),
        550,
      );
      return {
        ...deal,
        key: `outcome:${id}`,
        title: clean("Deal outcome · " + deal.title, 120),
        value,
        excerpt: value,
        edgeLabel: "Outcome for company",
        private: true,
      } satisfies SourceItem;
    }),
  );
  const companyIds = [
    ...new Set(
      rows
        .flatMap((row) => row.related ?? [])
        .map((key) => key.slice("company:".length)),
    ),
  ];
  if (companyIds.length > 200)
    throw new HttpError(
      422,
      "hubspot_outcomes_limit",
      "These deals are linked to more than 200 companies. No outcomes were imported.",
    );
  const companies = await hubspotCompanies(tokens, companyIds);
  return [
    ...companies.map((row) => hubspotRecord(row, true, tokens.account)),
    ...rows,
  ];
}

const segmentSchema = z.object({
  listId: hubspotNumericId,
  name: z.string().min(1),
  objectTypeId: z.string(),
});
const segmentSearch = z.object({
  lists: z.array(segmentSchema).max(50),
  hasMore: z.boolean().optional(),
});
const segmentMemberships = z.object({
  results: z.array(z.object({ recordId: hubspotNumericId })).max(100),
  paging: z
    .object({
      next: z.object({ after: z.string().min(1).max(1000) }).optional(),
    })
    .optional(),
});
const companyBatch = z.object({
  status: z.literal("COMPLETE"),
  results: z.array(crmRecord).max(100),
});
const hubspotBody = (access: string, body: unknown) => ({
  method: "POST",
  headers: { ...bearer(access).headers, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

async function segmentJson(access: string, path: string, body?: unknown) {
  const response = await request(
    hubListBase + path,
    body ? hubspotBody(access, body) : bearer(access),
  );
  if (response.status === 401 || response.status === 403)
    throw new HttpError(
      409,
      "hubspot_segment_scope",
      "Authorize segment access in HubSpot to choose a company segment.",
    );
  if (response.status === 404 && path !== "/search")
    throw new HttpError(
      404,
      "hubspot_segment_missing",
      "This HubSpot segment is unavailable. Search again.",
    );
  return readJson(response);
}

export async function hubspotSegments(access: string, query: string) {
  const parsed = segmentSearch.safeParse(
    await segmentJson(access, "/search", {
      objectTypeId: hubCompany,
      count: 50,
      ...(query ? { query } : {}),
    }),
  );
  if (!parsed.success) throw upstream();
  return {
    segments: parsed.data.lists
      .filter((row) => row.objectTypeId === hubCompany)
      .map((row) => ({ id: row.listId, name: row.name })),
    more: parsed.data.hasMore ?? false,
  };
}

async function hubspotCompanies(tokens: Credentials, members: string[]) {
  const batches = Array.from(
    { length: Math.ceil(members.length / 100) },
    (_, i) => members.slice(i * 100, (i + 1) * 100),
  );
  return (
    await Promise.all(
      batches.map(async (batch) => {
        const records = companyBatch.safeParse(
          await json(
            "https://api.hubapi.com/crm/objects/2026-03/companies/batch/read",
            hubspotBody(tokens.access, {
              properties: companyProperties,
              inputs: batch.map((id) => ({ id })),
            }),
          ),
        );
        if (!records.success) throw upstream();
        const requested = new Set(batch);
        return records.data.results.filter((row) => requested.has(row.id));
      }),
    )
  ).flat();
}

export async function hubspotSegmentItems(tokens: Credentials, id: string) {
  if (!hubspotId.safeParse(id).success) throw bad();
  const info = z
    .object({ list: segmentSchema })
    .safeParse(await segmentJson(tokens.access, "/" + id));
  if (!info.success) throw upstream();
  const segment = info.data.list;
  if (segment.listId !== id || segment.objectTypeId !== hubCompany)
    throw new HttpError(
      422,
      "hubspot_segment_type",
      "Choose a HubSpot company segment.",
    );
  const ids = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const params = new URLSearchParams({ limit: "100" });
    if (cursor) params.set("after", cursor);
    const members = segmentMemberships.safeParse(
      await segmentJson(tokens.access, `/${id}/memberships?${params}`),
    );
    if (!members.success) throw upstream();
    for (const member of members.data.results) ids.add(member.recordId);
    cursor = members.data.paging?.next?.after;
    if (!cursor) break;
  }
  if (cursor)
    throw new HttpError(
      422,
      "hubspot_segment_limit",
      "Choose a company segment with at most 500 members.",
    );
  const companies = await hubspotCompanies(tokens, [...ids]);
  const records = companies.map((row) =>
    hubspotRecord(row, true, tokens.account),
  );
  const observed = (key: "industry" | "city") =>
    [
      ...new Set(
        companies
          .map((c) => clean(c.properties[key] ?? "", 80))
          .filter(Boolean),
      ),
    ]
      .sort()
      .slice(0, 5)
      .join(", ");
  const name = clean(segment.name, 105);
  const industry = observed("industry"),
    cities = observed("city");
  const value = clean(
    [
      `Candidate audience from HubSpot segment “${name}”. ${records.length} ${records.length === 1 ? "company" : "companies"} observed.`,
      industry && `Reported industries: ${industry}.`,
      cities && `Reported cities: ${cities}.`,
    ]
      .filter(Boolean)
      .join(" "),
    550,
  );
  const profile: SourceItem = {
    key: "segment:" + id,
    kind: "ICP",
    title: "ICP · " + name,
    value,
    excerpt: clean(
      [
        value,
        ...records
          .map((record) => record.title)
          .sort()
          .slice(0, 15),
      ].join("\n"),
      2300,
    ),
    url:
      tokens.account && hubspotId.safeParse(tokens.account).success
        ? `https://app.hubspot.com/contacts/${tokens.account}/objectLists/${id}/`
        : undefined,
    related: records.map((record) => record.key).sort(),
  };
  return { name, companies: records, profile };
}
