import { z } from "zod";
import { bad, HttpError } from "../common";
export const providerId = z.enum(["drive", "hubspot"]);
export type Provider = z.infer<typeof providerId>;
const fileScope = "https://www.googleapis.com/auth/drive.file";
const hubScopes = [
  "oauth",
  "crm.objects.companies.read",
  "crm.objects.deals.read",
];
export const providerNames = { drive: "Google Drive", hubspot: "HubSpot" };
export function connectorConfig(provider: Provider) {
  const drive = provider === "drive";
  const prefix = drive ? "GOOGLE_DRIVE" : "HUBSPOT";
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
    authority: drive
      ? "https://accounts.google.com/o/oauth2/v2/auth"
      : "https://app.hubspot.com/oauth/authorize",
    token: drive
      ? "https://oauth2.googleapis.com/token"
      : "https://api.hubapi.com/oauth/2026-03/token",
    scope: drive ? fileScope : hubScopes.join(" "),
  };
}
const upstream = (status?: number) =>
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
async function request(url: string, init: RequestInit) {
  try {
    return await fetch(url, {
      ...init,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw upstream();
  }
}
async function json(url: string, init: RequestInit): Promise<unknown> {
  try {
    return JSON.parse(await readBounded(await request(url, init)));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw upstream();
  }
}
const bearer = (token: string) => ({
  headers: { Authorization: "Bearer " + token },
});
export type Credentials = {
  access: string;
  refresh: string;
  expires: number;
  account?: string;
};
const tokenSchema = z.object({
  access_token: z.string().min(1).max(12000),
  refresh_token: z.string().min(1).max(12000).optional(),
  expires_in: z.coerce.number().int().positive().max(86400),
  hub_id: z.union([z.string(), z.number()]).optional(),
  scope: z.string().optional(),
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
  const payload = await json(credentials.token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.secret,
      ...values,
    }),
  });
  const parsed = tokenSchema.safeParse(payload);
  if (!parsed.success) throw upstream();
  const token = parsed.data;
  if (token.scope && provider === "drive" && token.scope.trim() !== fileScope)
    throw new HttpError(
      403,
      "source_scope",
      "Authorize the dedicated Drive file permission to continue.",
    );
  const refresh = token.refresh_token ?? prior?.refresh;
  if (!refresh)
    throw new HttpError(
      409,
      "source_refresh",
      "Reconnect and grant continuing access to the source.",
    );
  return {
    access: token.access_token,
    refresh,
    expires: Date.now() + token.expires_in * 1000,
    account: token.hub_id === undefined ? prior?.account : String(token.hub_id),
  };
}
export type SourceItem = {
  key: string;
  title: string;
  value: string;
  excerpt: string;
  url?: string;
  related?: string[];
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
const hsId = z.string().regex(/^\d{1,30}$/);
const crmList = z.object({
  results: z
    .array(
      z.object({
        id: hsId,
        properties: z.record(z.string(), z.string().nullable()),
        associations: z
          .object({
            companies: z
              .object({ results: z.array(z.object({ id: hsId })) })
              .optional(),
          })
          .optional(),
      }),
    )
    .max(50),
});
export async function hubspotItems(tokens: Credentials) {
  const base = "https://api.hubapi.com/crm/v3/objects/";
  const paths = {
    companies: "companies?limit=50&properties=name,domain,industry,city",
    deals:
      "deals?limit=50&properties=dealname,dealstage,closedate&associations=companies",
  } as const;
  const results = await Promise.all(
    (["companies", "deals"] as const).map(async (type) => {
      const parsed = crmList.safeParse(
        await json(base + paths[type], bearer(tokens.access)),
      );
      if (!parsed.success) throw upstream();
      return parsed.data.results.map((item): SourceItem => {
        const company = type === "companies";
        const p = item.properties;
        const title =
          clean((company ? p.name : p.dealname) ?? "", 115) ||
          "HubSpot " + (company ? "company" : "deal");
        const detail = company
          ? [p.domain, p.industry, p.city]
          : [p.dealstage, p.closedate?.slice(0, 10)];
        const value = clean(
          [title, ...detail.filter(Boolean)].join(" · "),
          550,
        );
        const root =
          tokens.account && hsId.safeParse(tokens.account).success
            ? "https://app.hubspot.com/contacts/" +
              tokens.account +
              "/record/" +
              (company ? "0-2" : "0-3") +
              "/" +
              item.id
            : undefined;
        return {
          key: (company ? "company:" : "deal:") + item.id,
          title,
          value,
          excerpt: value,
          url: root,
          related: item.associations?.companies?.results.map(
            (c) => "company:" + c.id,
          ),
        };
      });
    }),
  );
  return results.flat();
}
