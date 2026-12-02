import { transaction } from "./db";
import { scanNext } from "./website/store";
import { queueScheduledWebsiteScans } from "./website/schedules";
import { deliverRevocations, synchronize } from "./sync";
export async function runJobs() {
  const scans = await queueScheduledWebsiteScans();
  const revocations = await deliverRevocations();
  const jobs = (
    await transaction(
      (db) =>
        db.query(`SELECT w.brain,(SELECT actor FROM website_members m WHERE m.brain=w.brain ORDER BY (role='owner') DESC,joined_at LIMIT 1) AS actor
 FROM website_brains w WHERE scan_mode IN ('shared','upbi') AND EXISTS(SELECT 1 FROM website_pages p WHERE p.brain=w.brain AND p.run_id=w.run_id AND (p.status='queued' OR p.status='reading' AND p.lease_until<now() OR w.scan_mode='upbi' AND p.status='read' AND NOT p.extracted AND (p.lease_until IS NULL OR p.lease_until<now())))
 AND NOT EXISTS(SELECT 1 FROM site_workspace_status s WHERE s.brain=w.brain AND s.suspended) ORDER BY started_at LIMIT 8`),
      true,
    )
  ).rows;
  let pages = 0;
  for (const job of jobs) {
    if (!job.actor) continue;
    await scanNext(job.brain, job.actor);
    pages++;
  }
  const links = (
    await transaction(
      (db) =>
        db.query(
          "SELECT brain FROM sync_links WHERE role='self' AND peer_brain IS NOT NULL AND revoked_at IS NULL AND (last_synced IS NULL OR last_synced<now()-interval '1 minute') AND (lease_until IS NULL OR lease_until<now()) AND NOT EXISTS(SELECT 1 FROM site_workspace_status s WHERE s.brain=sync_links.brain AND s.suspended) ORDER BY last_synced NULLS FIRST LIMIT 4",
        ),
      true,
    )
  ).rows;
  for (const l of links) {
    try {
      await synchronize(l.brain);
    } catch {
      await transaction((db) =>
        db.query(
          "UPDATE sync_links SET last_error='Cloud sync paused. Check the link and retry.' WHERE brain=$1",
          [l.brain],
        ),
      );
    }
  }
  return { pages, links: links.length, revocations, scans };
}
