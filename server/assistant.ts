import { z } from "zod";
import { type Db, transaction, lockBrain } from "./db";
import { bad, forbidden, invalid, unavailable, HttpError } from "./common";
import { needs, readItems, saveItem, type Access } from "./items";
import { catalogFields } from "./catalog";
import { scanStatus, nextAssistantPage, submitPage } from "./scan-plan";
import { rescan } from "./website/store";
import { webUrl } from "./website/fetch";
import { once } from "./receipts";
import { prepareSourceImport } from "./connections/import";
import { connectionToken } from "./connections/oauth";
import { hubspotId, hubspotSegments } from "./connections/providers";

const str = { type: "string" },
  strs = { type: "array", items: str };
function tool(
  name: string,
  scope: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
  write = false,
) {
  return {
    name,
    scope,
    scopes: scope === "scan:write" ? ["brain:read", scope] : [scope],
    write,
    description,
    inputSchema: {
      type: "object" as const,
      properties: {
        ...properties,
        ...(write
          ? {
              requestId: {
                type: "string",
                description: "Unique retry key for this operation.",
              },
            }
          : {}),
      },
      required: [...required, ...(write ? ["requestId"] : [])],
      additionalProperties: false,
    },
  };
}
export const toolDefinitions = [
  tool(
    "get_context",
    "brain:read",
    "Read approved company records allowed by this grant.",
    { id: str, query: str },
  ),
  tool(
    "find_fields",
    "brain:read",
    "Find stable field IDs, value shapes and required references in the public catalog.",
    { query: str, offset: { type: "integer" } },
  ),
  tool(
    "scan_status",
    "brain:read",
    "Get this brain’s stable scan job, mode and page counts.",
  ),
  tool(
    "start_scan",
    "scan:write",
    "Start a scan from a public company URL in this brain or resume an existing scan. The owner selects the permitted site.",
    { url: str },
    [],
    true,
  ),
  tool(
    "next_page",
    "scan:write",
    "Resume the next public URL. Respect robots.txt and site boundaries. In Shared mode interpret the saved evidence.",
    {},
  ),
  tool(
    "submit_page",
    "scan:write",
    "Save a page checkpoint. Use actual public page text as evidence. Mark inaccessible pages blocked; sitemap links include every in-scope URL.",
    {
      job: str,
      pageId: str,
      title: str,
      excerpt: str,
      links: strs,
      facts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            key: str,
            kind: {
              type: "string",
              enum: ["Offering", "Location", "Fact", "Company"],
            },
            label: str,
            value: str,
            excerpt: str,
          },
          required: ["key", "kind", "label", "value", "excerpt"],
        },
      },
      blocked: { type: "boolean" },
      reason: str,
    },
    ["job", "pageId"],
    true,
  ),
  tool(
    "propose_field",
    "knowledge:propose",
    "Propose a typed, sourced field for owner review.",
    {
      fieldId: str,
      subjectId: str,
      title: str,
      value: {},
      source: str,
      itemId: str,
      baseRevision: { type: "integer" },
    },
    ["fieldId", "subjectId", "title", "value", "source"],
    true,
  ),
  tool(
    "list_hubspot_company_segments",
    "source:hubspot-segments",
    "Find company segments in this brain's connected HubSpot account. Returns segment IDs and names. The owner must authorize segment access in Source connections first.",
    { query: str },
  ),
  tool(
    "import_hubspot_company_segment",
    "source:hubspot-segments",
    "Import only the companies in one selected HubSpot segment and create or update its sourced ICP draft. The owner must review the resulting findings before apps can use them.",
    { segmentId: str },
    ["segmentId"],
    true,
  ),
  tool(
    "save_memory",
    "memory:write",
    "Save a private memory, submit company knowledge for review, or write to an explicitly delegated team collection.",
    {
      title: str,
      value: str,
      source: str,
      visibility: { type: "string", enum: ["private", "company", "team"] },
      collectionId: str,
      itemId: str,
      baseRevision: { type: "integer" },
    },
    ["title", "value", "source"],
    true,
  ),
  tool(
    "recall_memory",
    "memory:read",
    "Recall memories visible to this account and assistant.",
    { query: str, id: str },
  ),
  tool(
    "list_skills",
    "skill:read",
    "List approved Skills shared with this assistant.",
    { query: str },
  ),
  tool(
    "get_skill",
    "skill:read",
    "Read a specific approved SKILL.md revision within the grant.",
    { id: str },
    ["id"],
  ),
  tool(
    "propose_skill",
    "skill:propose",
    "Propose portable SKILL.md instructions for owner review.",
    {
      title: str,
      value: str,
      source: str,
      recordRefs: strs,
      itemId: str,
      baseRevision: { type: "integer" },
    },
    ["title", "value", "source"],
    true,
  ),
];
export function enabledTools(g: Access | null) {
  return toolDefinitions.filter(
    (t) =>
      (!g || t.scopes.every((scope) => g.scopes.includes(scope))) &&
      (!t.write || process.env.UPBI_MCP_WRITES === "1"),
  );
}
async function live(db: Db, g: Access) {
  const q = await db.query(
    "SELECT id FROM assistant_consents a WHERE a.id=$1 AND a.brain=$2 AND a.actor=$3 AND a.client_id=$4 AND a.expires_at>now() AND a.revoked_at IS NULL AND NOT EXISTS(SELECT 1 FROM site_account_status s WHERE s.user_id=a.user_id AND s.suspended) AND NOT EXISTS(SELECT 1 FROM site_workspace_status s WHERE s.brain=a.brain AND s.suspended) FOR SHARE OF a",
    [g.id, g.brain, g.actor, g.clientId],
  );
  if (!q.rowCount) throw invalid();
}
export async function invoke(g: Access, name: string, args: any = {}) {
  const def = enabledTools(g).find((t) => t.name === name);
  if (!def) throw forbidden();
  const p = { brain: g.brain, actor: g.actor, grant: g };
  if (name === "list_hubspot_company_segments") {
    const input = z
      .strictObject({ query: z.string().trim().max(120).optional() })
      .safeParse(args);
    if (!input.success) throw bad();
    const { tokens } = await transaction(async (db) => {
      await live(db, g);
      return connectionToken(db, g.brain, g.actor, "hubspot");
    });
    const segments = await hubspotSegments(
      tokens.access,
      input.data.query ?? "",
    );
    await transaction((db) => live(db, g));
    return segments;
  }
  if (name === "import_hubspot_company_segment") {
    const input = z
      .strictObject({
        segmentId: hubspotId,
        requestId: z.string().min(8).max(128),
      })
      .safeParse(args);
    if (!input.success) throw bad();
    const { segmentId, requestId } = input.data;
    // Recheck the grant in the transaction that stages findings and records the retry receipt.
    await transaction((db) => live(db, g));
    const apply = await prepareSourceImport(
      g.brain,
      g.actor,
      "hubspot",
      [],
      segmentId,
    );
    return transaction(async (db) => {
      await live(db, g);
      await lockBrain(db, g.brain);
      return once(
        db,
        g.brain,
        g.id,
        "assistant:" + name,
        requestId,
        { segmentId },
        () => apply(db),
      );
    });
  }
  return transaction(async (db) => {
    await live(db, g);
    needs(p, def.scope);
    const execute = async () => {
      const match = (q: unknown, v: unknown) =>
        typeof q !== "string" ||
        JSON.stringify(v).toLowerCase().includes(q.toLowerCase());
      if (name === "find_fields") {
        const offset = Math.max(0, Number(args.offset) || 0),
          all = catalogFields.filter((f) =>
            match(args.query, [f.label, f.path, f.meaning, f.id]),
          );
        return { total: all.length, fields: all.slice(offset, offset + 40) };
      }
      if (name === "get_context") {
        const records = (
          await db.query(
            "SELECT k.id,w.label,k.data AS value,k.revision FROM knowledge k JOIN website_records w ON w.brain=k.brain AND w.id=k.id JOIN sources s ON s.brain=k.brain AND s.id=k.source_id WHERE k.brain=$1 AND k.id=ANY($2) AND k.approved AND k.visibility='grantable' AND s.active AND (NOT s.restricted OR EXISTS(SELECT 1 FROM assistant_releases ar WHERE ar.consent_id=$3 AND ar.brain=k.brain AND ar.record_id=k.id AND ar.revision=k.revision)) ORDER BY k.id",
            [g.brain, g.recordIds, g.id],
          )
        ).rows;
        const items = [...records, ...(await readItems(db, p, "field"))].filter(
          (v) => (!args.id || v.id === args.id) && match(args.query, v),
        );
        if (args.id && !items.length) throw unavailable();
        return { items };
      }
      if (name === "scan_status") return scanStatus(db, p);
      if (name === "start_scan") {
        await lockBrain(db, g.brain);
        const st = await scanStatus(db, p);
        if (
          args.url &&
          st.url &&
          webUrl(args.url).hostname.replace(/^www\./, "") !==
            webUrl(st.url).hostname.replace(/^www\./, "")
        )
          throw forbidden();
        if (!st.url) {
          if (!args.url) throw bad();
          await rescan(db, g.brain, g.actor, args.url);
        }
        return scanStatus(db, p);
      }
      if (name === "next_page") return nextAssistantPage(db, p);
      if (name === "submit_page") return submitPage(db, p, args);
      if (
        name === "save_memory" ||
        name === "propose_field" ||
        name === "propose_skill"
      ) {
        const kind =
          name === "save_memory"
            ? "memory"
            : name === "propose_field"
              ? "field"
              : "skill";
        return saveItem(db, p, {
          ...args,
          kind,
          visibility:
            kind === "memory" ? (args.visibility ?? "private") : "company",
        });
      }
      const items = (
        await readItems(
          db,
          p,
          name === "recall_memory" ? "memory" : "skill",
          args.id,
        )
      ).filter((v) => match(args.query, v));
      if (args.id && !items.length) throw unavailable();
      return { items };
    };
    if (!def.write) return execute();
    if (
      typeof args.requestId !== "string" ||
      args.requestId.length < 8 ||
      args.requestId.length > 128
    )
      throw new HttpError(
        400,
        "retry_key",
        "Supply a stable requestId for this write.",
      );
    await lockBrain(db, g.brain);
    return once(
      db,
      g.brain,
      g.id,
      "assistant:" + name,
      args.requestId,
      args,
      execute,
    );
  });
}
