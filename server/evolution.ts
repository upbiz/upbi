import definitions from "../docs/contract/fixture-profiles.json";
import {
  bad,
  digest,
  forbidden,
  HttpError,
  registry,
  unavailable,
  type Brain,
  type Grant,
} from "./common";
import type { Db } from "./db";
import {
  canReadRevision,
  canCite,
  type RecordRights,
  type Release,
} from "./record-access";
import { action } from "./permissions";

type Revision = RecordRights & {
  type: string;
  data: Record<string, any>;
  source_id: string;
  restricted: boolean;
  active: boolean;
  recorded_at: Date | null;
  historical_value: unknown;
  predecessor: string | null;
  ended: boolean;
};

async function loadRecord(db: Db, grant: Grant, id: string, at: string | null) {
  const row = (
    await db.query<Revision>(
      `
    SELECT k.id,k.type,k.data,k.approved,k.visibility,
      COALESCE(h.revision,k.revision) AS revision, s.id AS source_id,s.restricted,s.active,
      h.recorded_at,h.value AS historical_value,m.predecessor,
      COALESCE(clock_timestamp()>=m.legacy_end,false) AS ended
    FROM knowledge k
    LEFT JOIN LATERAL (SELECT r.* FROM record_history r
      WHERE r.brain=k.brain AND r.record_id=k.id AND k.type='FinancialMetric'
        AND ($3::timestamptz IS NULL OR r.recorded_at <= $3)
      ORDER BY r.recorded_at DESC,r.revision DESC LIMIT 1) h ON true
    JOIN sources s ON s.brain=k.brain AND s.id=COALESCE(h.source_id,k.source_id)
    LEFT JOIN size_migrations m ON m.brain=k.brain AND (m.predecessor=k.id OR m.successor=k.id)
    WHERE k.brain=$1 AND k.id=$2 AND (k.type<>'FinancialMetric' OR h.record_id IS NOT NULL)`,
      [grant.brain, id, at],
    )
  ).rows[0];
  if (!row) return undefined;
  const releases = (
    await db.query<Release>(
      "SELECT grant_id,record_id,revision FROM releases WHERE brain=$1 AND record_id=$2 AND grant_id=$3 AND revision=$4",
      [grant.brain, id, grant.id, row.revision],
    )
  ).rows;
  if (!canReadRevision(row, row, releases, grant)) return undefined;
  return row;
}

async function read(
  db: Db,
  grant: Grant,
  id: string,
  types: string[],
  at: string | null,
) {
  if (!grant.scope.readRecordIds.includes(id)) throw unavailable();
  const r = await loadRecord(db, grant, id, at);
  if (!r || !types.includes(r.type)) throw unavailable();
  if (r.type === "LegacyAudienceSize" && r.ended)
    throw new HttpError(410, "retired", "Compatibility window ended.");
  const sourceIds = canCite(
    { id: r.source_id, active: r.active, restricted: r.restricted },
    grant,
  )
    ? [r.source_id]
    : [];
  const base = {
    id: r.id,
    type: r.type,
    revision: r.revision,
    fieldId: r.data.fieldId,
  };
  if (r.type === "FinancialMetric")
    return {
      ...base,
      period: r.data.period,
      value: r.historical_value,
      recordedAt: r.recorded_at!.toISOString().replace(".000Z", "Z"),
      sourceIds,
    };
  const prior =
    r.type === "AudienceSizeRange" &&
    r.predecessor &&
    grant.scope.readRecordIds.includes(r.predecessor)
      ? await loadRecord(db, grant, r.predecessor, null)
      : undefined;
  return {
    ...base,
    value: r.data.value,
    ...(prior && !prior.ended ? { predecessorId: prior.id } : {}),
    sourceIds,
  };
}

export async function fixtureRead(
  db: Db,
  brain: Brain,
  grant: Grant,
  path: string[],
  q: URLSearchParams,
) {
  action(grant, "record:read");
  const definition = definitions.profiles.find(
    (p) => p.id === grant.scope.profile,
  )!;
  const endpoint = path.join("/");
  if (endpoint === "discover") {
    const retired =
      definition.types.includes("LegacyAudienceSize") &&
      (
        await db.query(
          "SELECT 1 FROM size_migrations WHERE brain=$1 HAVING count(*)>0 AND bool_and(clock_timestamp()>=legacy_end)",
          [brain.id],
        )
      ).rowCount === 1;
    return {
      issuer: brain.issuer,
      businessId: brain.id,
      registryVersion: registry.version,
      registryHref: "/api/v1/registry",
      registrySha256: digest(registry),
      profiles: retired
        ? []
        : [
            {
              id: definition.id,
              readHref: "/api/v1/context?profile=" + definition.id,
              sha256: digest(definition),
            },
          ],
      actions: grant.scope.actions,
    };
  }
  if (endpoint === "registry") return registry;
  if (q.get("profile") !== definition.id)
    throw new HttpError(406, "unsupported_profile", "Profile unavailable.");
  const at = q.get("knownAt");
  if (at !== null) {
    action(grant, "history:read");
    if (
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
        at,
      ) ||
      !Number.isFinite(Date.parse(at))
    )
      throw bad();
  }
  if (path[0] === "records" && path.length === 2)
    return read(db, grant, path[1], definition.types, at);
  if (endpoint === "context") {
    if (at !== null) throw forbidden();
    const items = [];
    for (const id of grant.scope.readRecordIds) {
      try {
        items.push(await read(db, grant, id, definition.types, null));
      } catch (e) {
        if (!(e instanceof HttpError) || e.status !== 404) throw e;
      }
    }
    return { profile: definition.id, items };
  }
  throw unavailable();
}
