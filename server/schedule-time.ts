export type Cadence = "daily" | "weekly" | "monthly";

export function nextScheduledRun(cadence: Cadence, from: Date) {
  const next = new Date(from);
  next.setUTCHours(6, 0, 0, 0);
  if (next <= from) next.setUTCDate(next.getUTCDate() + 1);
  if (cadence === "weekly")
    next.setUTCDate(next.getUTCDate() + ((8 - next.getUTCDay()) % 7));
  if (cadence === "monthly" && next.getUTCDate() !== 1)
    next.setUTCMonth(next.getUTCMonth() + 1, 1);
  return next;
}
