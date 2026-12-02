import { bad, digest, HttpError, id } from "../common";
import { lockBrain, transaction, type Db } from "../db";
import { evidence } from "../ingestion";
import { requireOwner } from "../site-access";
import { ensureRecord } from "../website/store";
import { connectionToken } from "./oauth";
import {
  driveItem,
  drivePolicy,
  hubspotDealOutcomes,
  hubspotItems,
  hubspotSegmentItems,
  type Provider,
  type SourceItem,
} from "./providers";
import { quickbooksProfitAndLoss, stripeOutcomes } from "./finance";
import {
  connectorCatalog,
  resourceImports,
  type ResourceImport,
} from "./catalog";
import {
  importSelectedResource,
  salesforceOutcomes,
} from "./workspace-providers";

type ImportOptions =
  | { kind: "drive-policies"; targets: string[] }
  | { kind: "hubspot-outcomes" }
  | { kind: "stripe-outcomes" }
  | { kind: "quickbooks-profit-loss"; month: string }
  | { kind: ResourceImport; resourceId: string }
  | { kind: "salesforce-outcomes" };

export async function requirePolicyTargets(
  db: Db,
  brain: string,
  targets: string[],
) {
  const unique = [...new Set(targets)];
  if (!unique.length) return;
  const validated = await db.query(
    `SELECT w.id FROM website_records w JOIN knowledge k USING(brain,id)
     WHERE w.brain=$1 AND w.id=ANY($2::text[]) AND w.kind IN ('Offering','Location') AND k.approved`,
    [brain, unique],
  );
  if (validated.rowCount !== unique.length) throw bad();
}

export async function importSource(
  brain: string,
  actor: string,
  provider: Provider,
  files: string[],
  segmentId?: string,
  options?: ImportOptions,
) {
  return transaction(
    await prepareSourceImport(
      brain,
      actor,
      provider,
      files,
      segmentId,
      options,
    ),
  );
}

export async function prepareSourceImport(
  brain: string,
  actor: string,
  provider: Provider,
  files: string[],
  segmentId?: string,
  options?: ImportOptions,
) {
  if (options && !options.kind.startsWith(provider + "-")) throw bad();
  if (segmentId && (provider !== "hubspot" || options)) throw bad();
  const observedAt = new Date();
  const { tokens, generation } = await transaction((db) =>
    connectionToken(db, brain, actor, provider),
  );
  const segment = segmentId
    ? await hubspotSegmentItems(tokens, segmentId)
    : undefined;
  const selectedFiles = [...new Set(files)];
  const items: SourceItem[] =
    options && "resourceId" in options
      ? await importSelectedResource(
          resourceImports[options.kind].provider,
          tokens.access,
          options.resourceId,
        )
      : options?.kind === "salesforce-outcomes"
        ? await salesforceOutcomes(tokens)
        : segment
          ? [...segment.companies, segment.profile]
          : options?.kind === "hubspot-outcomes"
            ? await hubspotDealOutcomes(tokens)
            : options?.kind === "stripe-outcomes"
              ? await stripeOutcomes(tokens, observedAt)
              : options?.kind === "quickbooks-profit-loss"
                ? await quickbooksProfitAndLoss(
                    tokens,
                    options.month,
                    observedAt,
                  )
                : options?.kind === "drive-policies"
                  ? await Promise.all(
                      selectedFiles.map((file) =>
                        drivePolicy(tokens.access, file, options.targets),
                      ),
                    )
                  : provider === "drive"
                    ? await Promise.all(
                        selectedFiles.map((file) =>
                          driveItem(tokens.access, file),
                        ),
                      )
                    : provider === "hubspot"
                      ? await hubspotItems(tokens)
                      : [];
  const key = (external: string) =>
    provider === "drive" || provider === "outlook" || provider === "teams"
      ? external
      : `${tokens.account ?? generation}:${external}`;
  return async (db: Db) => {
    await lockBrain(db, brain);
    await requireOwner(db, brain, actor);
    const active = await db.query(
      "SELECT 1 FROM source_connections WHERE brain=$1 AND provider=$2 AND generation=$3",
      [brain, provider, generation],
    );
    if (!active.rowCount)
      throw new HttpError(
        409,
        "source_changed",
        "The connection changed during import. Try again.",
      );
    if (options?.kind === "drive-policies")
      await requirePolicyTargets(db, brain, options.targets);
    const existing = (
      await db.query<{
        external_id: string;
        fingerprint: string;
        record_id: string;
        imported_at: Date;
      }>(
        "SELECT external_id,fingerprint,record_id,imported_at FROM source_connector_items WHERE brain=$1 AND provider=$2 AND external_id=ANY($3::text[])",
        [
          brain,
          provider,
          items.flatMap((item) => [
            key(item.key),
            ...(item.related ?? []).map(key),
          ]),
        ],
      )
    ).rows;
    const known = new Map(existing.map((row) => [row.external_id, row]));
    const ids = new Map(
      existing.map((row) => [row.external_id, row.record_id]),
    );
    let pending = 0;
    for (const item of items) {
      const external = key(item.key),
        old = known.get(external);
      if (old && old.imported_at > observedAt) continue;
      const fingerprint = digest({
        title: item.title,
        value: item.value,
        excerpt: item.excerpt,
        url: item.url,
        ...(item.kind === "ICP" ? { members: item.related } : {}),
        ...(item.targetIds?.length
          ? { targets: [...new Set(item.targetIds)].sort() }
          : {}),
      });
      if (old?.fingerprint === fingerprint) {
        await db.query(
          "UPDATE source_connector_items SET imported_at=$4 WHERE brain=$1 AND provider=$2 AND external_id=$3",
          [brain, provider, external, observedAt],
        );
        continue;
      }
      const source = await evidence(
        db,
        brain,
        `${connectorCatalog[provider].name} · ${item.title}`,
        item.excerpt,
      );
      const record = await ensureRecord(
        db,
        brain,
        `source:${provider}:${external}`,
        item.kind ?? "Fact",
        item.title,
        item.value,
        source,
      );
      if (item.private && !old)
        await db.query(
          "UPDATE knowledge SET visibility='private' WHERE brain=$1 AND id=$2",
          [brain, record],
        );
      const { revision } = (
        await db.query<{ revision: number }>(
          "SELECT revision FROM knowledge WHERE brain=$1 AND id=$2",
          [brain, record],
        )
      ).rows[0];
      await db.query(
        "UPDATE website_findings SET status='dismissed' WHERE brain=$1 AND record_id=$2 AND connector_base_revision IS NOT NULL AND status='pending'",
        [brain, record],
      );
      await db.query(
        `INSERT INTO website_findings(brain,id,record_id,source_id,actor,value,status,connector_base_revision,connector_url)
        VALUES($1,$2,$3,$4,$5,$6,'pending',$7,$8)`,
        [
          brain,
          id(),
          record,
          source,
          actor,
          item.value,
          revision,
          item.url ?? null,
        ],
      );
      await db.query(
        `INSERT INTO source_connector_items(brain,provider,external_id,fingerprint,record_id,source_id,url,imported_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(brain,provider,external_id) DO UPDATE SET fingerprint=excluded.fingerprint,
        source_id=excluded.source_id,url=excluded.url,imported_at=excluded.imported_at`,
        [
          brain,
          provider,
          external,
          fingerprint,
          record,
          source,
          item.url ?? null,
          observedAt,
        ],
      );
      ids.set(external, record);
      pending++;
    }
    for (const item of items) {
      if (
        !item.edgeLabel &&
        !item.key.startsWith("deal:") &&
        item.kind !== "ICP"
      )
        continue;
      const external = key(item.key),
        from = ids.get(external);
      if (
        !from ||
        (known.get(external)?.imported_at ?? observedAt) > observedAt
      )
        continue;
      await db.query(
        "DELETE FROM source_connector_edges WHERE brain=$1 AND from_id=$2",
        [brain, from],
      );
      const targets = (item.related ?? []).map((external) =>
        ids.get(key(external)),
      );
      for (const to of new Set([...targets, ...(item.targetIds ?? [])])) {
        if (to)
          await db.query(
            "INSERT INTO source_connector_edges(brain,from_id,to_id,label) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            [
              brain,
              from,
              to,
              item.edgeLabel ??
                (item.kind === "ICP"
                  ? "Member of source segment"
                  : "Associated in HubSpot"),
            ],
          );
      }
    }
    await db.query(
      "UPDATE source_connections SET imported_at=greatest(imported_at,$3) WHERE brain=$1 AND provider=$2",
      [brain, provider, observedAt],
    );
    return {
      pending,
      checked: segment?.companies.length ?? items.length,
      ...(segment ? { segment: segment.name } : {}),
    };
  };
}
