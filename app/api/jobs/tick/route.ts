import { runJobs } from "@/server/jobs";
import { runScheduledImports } from "@/server/connections/schedules";
import { invalid } from "@/server/common";
import { json, problem } from "@/server/http";
import { timingSafeEqual, createHash } from "node:crypto";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const digest = (s: string) => createHash("sha256").update(s).digest();
export async function GET(req: Request) {
  try {
    const key = process.env.CRON_SECRET;
    if (
      !key ||
      !timingSafeEqual(
        digest(req.headers.get("authorization") ?? ""),
        digest("Bearer " + key),
      )
    )
      throw invalid();
    const end = Date.now() + 25000;
    const imports = await runScheduledImports();
    const scans = { started: 0, failed: 0 };
    let reads = 0;
    do {
      const result = await runJobs();
      reads += result.pages;
      scans.started += result.scans.started;
      scans.failed += result.scans.failed;
      if (!result.pages) break;
    } while (Date.now() < end);
    return json({ processed: reads, imports, scans });
  } catch (e) {
    return problem(e);
  }
}
