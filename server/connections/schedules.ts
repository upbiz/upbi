import { bad, digest, HttpError, id, unavailable } from "../common";
import { lockBrain, transaction, type Db } from "../db";
import { requireOwner } from "../site-access";
import { prepareSourceImport, requirePolicyTargets } from "./import";
import { sourceDeadline, type Provider } from "./providers";
import type {
  Cadence,
  ImportSchedule,
  ScheduleSelection,
} from "./schedule-config";

export function nextImportRun(cadence: Cadence, from: Date) {
  const next = new Date(from);
  next.setUTCHours(6, 0, 0, 0);
  if (next <= from) next.setUTCDate(next.getUTCDate() + 1);
  if (cadence === "weekly")
    next.setUTCDate(next.getUTCDate() + ((8 - next.getUTCDay()) % 7));
  if (cadence === "monthly" && next.getUTCDate() !== 1)
    next.setUTCMonth(next.getUTCMonth() + 1, 1);
  return next;
}

export function previousReportMonth(at: Date) {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
}

export async function saveImportSchedule(
  db: Db,
  brain: string,
  actor: string,
  provider: Provider,
  selection: ScheduleSelection,
  cadence: Cadence,
) {
  if (!selection.kind.startsWith(provider + "-")) throw bad();
  await lockBrain(db, brain);
  await requireOwner(db, brain, actor);
  const connected = await db.query(
    "SELECT 1 FROM source_connections WHERE brain=$1 AND provider=$2",
    [brain, provider],
  );
  if (!connected.rowCount)
    throw new HttpError(
      409,
      "source_disconnected",
      "Connect this source before scheduling an import.",
    );
  if (selection.kind === "drive-policies")
    await requirePolicyTargets(db, brain, selection.targets);
  const selectionKey = digest({
    kind: selection.kind,
    ...(selection.kind === "hubspot-segment"
      ? { segment: selection.segmentId }
      : {}),
    ...("resourceId" in selection ? { resource: selection.resourceId } : {}),
    ...("files" in selection
      ? { files: [...new Set(selection.files)].sort() }
      : {}),
  });
  if ("files" in selection) {
    const overlap = await db.query(
      `SELECT 1 FROM source_import_schedules WHERE brain=$1 AND provider=$2 AND selection_key<>$3
       AND selection->>'kind'=$4 AND (selection->'files') ?| $5::text[] LIMIT 1`,
      [brain, provider, selectionKey, selection.kind, selection.files],
    );
    if (overlap.rowCount)
      throw new HttpError(
        409,
        "source_schedule_overlap",
        "One of these files is already in another schedule for this import. Choose a different set or remove the existing schedule.",
      );
  }
  await db.query(
    `INSERT INTO source_import_schedules(brain,provider,id,actor,selection_key,selection,cadence,next_run_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (brain,provider,selection_key) DO UPDATE SET actor=excluded.actor,selection=excluded.selection,
      cadence=excluded.cadence,next_run_at=excluded.next_run_at,lease=NULL,lease_until=NULL`,
    [
      brain,
      provider,
      id(),
      actor,
      selectionKey,
      selection,
      cadence,
      nextImportRun(cadence, new Date()),
    ],
  );
}

export async function changeImportSchedule(
  db: Db,
  brain: string,
  actor: string,
  provider: Provider,
  schedule: string,
  change: "pause" | "resume" | "remove",
) {
  await lockBrain(db, brain);
  await requireOwner(db, brain, actor);
  const key = [brain, provider, schedule];
  const where = "brain=$1 AND provider=$2 AND id=$3";
  const { rows } = await db.query<{ cadence: Cadence }>(
    `SELECT cadence FROM source_import_schedules WHERE ${where}`,
    key,
  );
  if (!rows[0]) throw unavailable();
  if (change === "remove") {
    await db.query(`DELETE FROM source_import_schedules WHERE ${where}`, key);
    return;
  }
  await db.query(
    `UPDATE source_import_schedules SET actor=$4,next_run_at=$5,lease=NULL,lease_until=NULL WHERE ${where}`,
    [
      ...key,
      actor,
      change === "resume" ? nextImportRun(rows[0].cadence, new Date()) : null,
    ],
  );
}

export async function listImportSchedules(
  db: Db,
  brain: string,
  actor: string,
) {
  await requireOwner(db, brain, actor);
  return (
    await db.query<ImportSchedule & { provider: Provider }>(
      `SELECT id,provider,selection,cadence,next_run_at AS "nextRunAt",last_run_at AS "lastRunAt",
      last_status AS "lastStatus",last_checked AS checked,last_pending AS pending
     FROM source_import_schedules WHERE brain=$1 ORDER BY id`,
      [brain],
    )
  ).rows.map((row) => ({
    ...row,
    nextRunAt: row.nextRunAt && new Date(row.nextRunAt).toISOString(),
    lastRunAt: row.lastRunAt && new Date(row.lastRunAt).toISOString(),
  }));
}

type Claimed = {
  brain: string;
  id: string;
  actor: string;
  provider: Provider;
  selection: ScheduleSelection;
  cadence: Cadence;
  lease: string;
};

async function claimImport(now: Date) {
  return transaction(
    async (db) =>
      (
        await db.query<Claimed>(
          `WITH due AS (
       SELECT s.brain,s.id FROM source_import_schedules s
       WHERE s.next_run_at<=$1 AND (s.lease_until IS NULL OR s.lease_until<=$1)
       AND EXISTS (SELECT 1 FROM website_members m WHERE m.brain=s.brain AND m.actor=s.actor AND m.role='owner')
       AND NOT EXISTS (SELECT 1 FROM site_workspace_status st WHERE st.brain=s.brain AND st.suspended)
       ORDER BY s.next_run_at,s.id LIMIT 1 FOR UPDATE OF s SKIP LOCKED
     ) UPDATE source_import_schedules s SET lease=$2,lease_until=$1::timestamptz+interval '90 seconds'
       FROM due WHERE s.brain=due.brain AND s.id=due.id
       RETURNING s.brain,s.id,s.actor,s.provider,s.selection,s.cadence,s.lease`,
          [now, id()],
        )
      ).rows[0],
  );
}

function prepareSchedule(job: Claimed, now: Date) {
  const { brain, actor, provider, selection } = job;
  const files = "files" in selection ? selection.files : [];
  switch (selection.kind) {
    case "drive-files":
    case "hubspot-records":
      return prepareSourceImport(brain, actor, provider, files);
    case "hubspot-segment":
      return prepareSourceImport(
        brain,
        actor,
        provider,
        [],
        selection.segmentId,
      );
    case "quickbooks-profit-loss":
      return prepareSourceImport(brain, actor, provider, [], undefined, {
        ...selection,
        month: previousReportMonth(now),
      });
    default:
      return prepareSourceImport(
        brain,
        actor,
        provider,
        files,
        undefined,
        selection,
      );
  }
}

export async function runScheduledImports(budgetMs = 18000) {
  const deadline = Date.now() + budgetMs;
  const signal = AbortSignal.timeout(budgetMs);
  const results = await Promise.all(
    Array.from({ length: 3 }, async () => {
      let completed = 0;
      let failed = 0;
      while (Date.now() < deadline) {
        const now = new Date();
        const job = await claimImport(now);
        if (!job) break;
        const key = [job.brain, job.id, job.lease];
        try {
          const apply = await sourceDeadline.run(signal, () =>
            prepareSchedule(job, now),
          );
          const saved = await transaction(async (db) => {
            await lockBrain(db, job.brain);
            const active = await db.query(
              "SELECT 1 FROM source_import_schedules WHERE brain=$1 AND id=$2 AND lease=$3 FOR UPDATE",
              key,
            );
            if (!active.rowCount) return false;
            const result = await apply(db);
            await db.query(
              `UPDATE source_import_schedules SET lease=NULL,lease_until=NULL,last_run_at=now(),last_status='completed',
             last_checked=$4,last_pending=$5,next_run_at=$6 WHERE brain=$1 AND id=$2 AND lease=$3`,
              [
                ...key,
                result.checked,
                result.pending,
                nextImportRun(job.cadence, new Date()),
              ],
            );
            return true;
          });
          if (saved) completed++;
        } catch {
          // Keep provider errors and credentials out of the schedule details.
          const result = await transaction((db) =>
            db.query(
              `UPDATE source_import_schedules SET lease=NULL,lease_until=NULL,last_run_at=now(),last_status='failed',
           last_checked=NULL,last_pending=NULL,next_run_at=$4 WHERE brain=$1 AND id=$2 AND lease=$3`,
              [...key, nextImportRun("daily", new Date())],
            ),
          );
          if (result.rowCount) failed++;
        }
      }
      return { completed, failed };
    }),
  );
  return results.reduce(
    (total, result) => ({
      completed: total.completed + result.completed,
      failed: total.failed + result.failed,
    }),
    { completed: 0, failed: 0 },
  );
}
