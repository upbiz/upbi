import { z } from "zod";
import { bad, HttpError, id, unavailable } from "../common";
import { lockBrain, transaction, type Db } from "../db";
import { nextScheduledRun, type Cadence } from "../schedule-time";
import { membership, ownerOnly, rescan, websiteScanTarget } from "./store";
import type { ScanScope } from "./types";

const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("save"),
    scope: z.enum(["site", "page"]),
    url: z.string().trim().max(2000).optional(),
    cadence: z.enum(["daily", "weekly", "monthly"]),
  }),
  z.strictObject({
    action: z.enum(["pause", "resume", "remove"]),
    id: z.uuid(),
  }),
]);

function requireAutomaticScan(member: {
  scan_mode: string;
  start_url: string | null;
}) {
  if (!member.start_url)
    throw new HttpError(
      400,
      "missing_website",
      "Scan a website before setting a schedule.",
    );
  if (member.scan_mode !== "upbi")
    throw new HttpError(
      409,
      "different_mode",
      "Select UPBI crawl and extraction to run scheduled scans.",
    );
}

export async function changeWebsiteSchedule(
  db: Db,
  brain: string,
  actor: string,
  input: unknown,
) {
  const parsed = command.safeParse(input);
  if (!parsed.success) throw bad();
  const change = parsed.data;
  await lockBrain(db, brain);
  const member = await membership(db, brain, actor);
  ownerOnly(member);
  if (change.action === "save") {
    requireAutomaticScan(member);
    if (change.scope === "page" && !change.url) throw bad();
    const url =
      change.scope === "page" ? websiteScanTarget(member, change.url).href : "";
    await db.query(
      `INSERT INTO website_scan_schedules(brain,id,actor,scope,url,cadence,next_run_at)
        VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (brain,scope,url) DO UPDATE SET actor=excluded.actor,
          cadence=excluded.cadence,next_run_at=excluded.next_run_at`,
      [
        brain,
        id(),
        actor,
        change.scope,
        url,
        change.cadence,
        nextScheduledRun(change.cadence, new Date()),
      ],
    );
    return;
  }
  const {
    rows: [schedule],
  } = await db.query<{ cadence: Cadence }>(
    "SELECT cadence FROM website_scan_schedules WHERE brain=$1 AND id=$2",
    [brain, change.id],
  );
  if (!schedule) throw unavailable();
  if (change.action === "remove") {
    await db.query(
      "DELETE FROM website_scan_schedules WHERE brain=$1 AND id=$2",
      [brain, change.id],
    );
    return;
  }
  if (change.action === "resume") requireAutomaticScan(member);
  await db.query(
    "UPDATE website_scan_schedules SET actor=$3,next_run_at=$4 WHERE brain=$1 AND id=$2",
    [
      brain,
      change.id,
      actor,
      change.action === "pause"
        ? null
        : nextScheduledRun(schedule.cadence, new Date()),
    ],
  );
}

export async function queueScheduledWebsiteScans(now = new Date()) {
  const due = await transaction(
    async (db) =>
      (
        await db.query<{ brain: string; id: string }>(
          `SELECT s.brain,s.id FROM website_scan_schedules s
        JOIN website_brains w ON w.brain=s.brain
        JOIN website_members m ON m.brain=s.brain AND m.actor=s.actor AND m.role='owner'
        WHERE s.next_run_at<=$1 AND NOT EXISTS (
          SELECT 1 FROM site_workspace_status st WHERE st.brain=s.brain AND st.suspended
        ) AND NOT EXISTS (
          SELECT 1 FROM website_pages p WHERE p.brain=s.brain AND p.run_id=w.run_id AND
            (p.status IN ('queued','reading') OR (w.scan_mode='upbi' AND p.status='read' AND NOT p.extracted))
        ) ORDER BY s.next_run_at,s.id LIMIT 8`,
          [now],
        )
      ).rows,
    true,
  );
  const results = { started: 0, failed: 0 };
  for (const { brain, id } of due) {
    const result = await transaction(async (db) => {
      await lockBrain(db, brain);
      const {
        rows: [schedule],
      } = await db.query<{
        actor: string;
        scope: ScanScope;
        url: string;
        cadence: Cadence;
        scan_mode: string;
        start_url: string | null;
      }>(
        `SELECT s.actor,s.scope,s.url,s.cadence,w.scan_mode,w.start_url
          FROM website_scan_schedules s JOIN website_brains w ON w.brain=s.brain
          JOIN website_members m ON m.brain=s.brain AND m.actor=s.actor AND m.role='owner'
          WHERE s.brain=$1 AND s.id=$2 AND s.next_run_at<=$3 AND NOT EXISTS (
            SELECT 1 FROM site_workspace_status st WHERE st.brain=s.brain AND st.suspended
          )`,
        [brain, id, now],
      );
      if (!schedule) return;
      await db.query("SAVEPOINT scheduled_scan");
      try {
        requireAutomaticScan(schedule);
        const run = await rescan(
          db,
          brain,
          schedule.actor,
          schedule.url || undefined,
          schedule.scope,
          false,
        );
        if (!run) return;
        await db.query(
          `UPDATE website_scan_schedules SET last_run_id=$3,last_run_at=$4,last_status='running',
            last_error=NULL,next_run_at=$5 WHERE brain=$1 AND id=$2`,
          [brain, id, run, now, nextScheduledRun(schedule.cadence, now)],
        );
        return "started" as const;
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        await db.query("ROLLBACK TO SAVEPOINT scheduled_scan");
        await db.query(
          `UPDATE website_scan_schedules SET last_run_id=NULL,last_run_at=$3,last_status='failed',
            last_error=$4,next_run_at=$5 WHERE brain=$1 AND id=$2`,
          [
            brain,
            id,
            now,
            error.message,
            nextScheduledRun(schedule.cadence, now),
          ],
        );
        return "failed" as const;
      }
    });
    if (result) results[result]++;
  }
  return results;
}
