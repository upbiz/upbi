import { runJobs } from "../server/jobs";
import { runScheduledImports } from "../server/connections/schedules";
import { pool } from "../server/db";
import { setTimeout } from "node:timers/promises";
let stopped = false;
process.on("SIGTERM", () => {
  stopped = true;
});
process.on("SIGINT", () => {
  stopped = true;
});
async function main() {
  do {
    try {
      await runScheduledImports();
      const r = await runJobs();
      if (!r.pages && !stopped && !process.argv.includes("--once"))
        await setTimeout(5000);
    } catch {
      console.error("Worker paused after a failed job.");
      if (!stopped) await setTimeout(5000);
    }
  } while (!stopped && !process.argv.includes("--once"));
}
main().finally(() => pool().end());
