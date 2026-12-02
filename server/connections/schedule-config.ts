import { z } from "zod";

export const scheduleCadence = z.enum(["daily", "weekly", "monthly"]);
export type Cadence = z.infer<typeof scheduleCadence>;
const files = z
  .array(z.string().regex(/^[A-Za-z0-9_-]{6,200}$/))
  .min(1)
  .max(10);

export const scheduleSelection = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("drive-files"), files }),
  z.strictObject({
    kind: z.literal("drive-policies"),
    files,
    targets: z.array(z.uuid()).max(2),
  }),
  z.strictObject({ kind: z.literal("hubspot-records") }),
  z.strictObject({
    kind: z.literal("hubspot-segment"),
    segmentId: z.string().regex(/^\d{1,30}$/),
    label: z.string().trim().max(120).optional(),
  }),
  z.strictObject({ kind: z.literal("hubspot-outcomes") }),
  z.strictObject({ kind: z.literal("stripe-outcomes") }),
  z.strictObject({ kind: z.literal("quickbooks-profit-loss") }),
]);
export type ScheduleSelection = z.infer<typeof scheduleSelection>;
export type ImportSchedule = {
  id: string;
  selection: ScheduleSelection;
  cadence: Cadence;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: "completed" | "failed" | null;
  checked: number | null;
  pending: number | null;
};

export const scheduleLabels: Record<ScheduleSelection["kind"], string> = {
  "drive-files": "Files",
  "drive-policies": "Policies and SOPs",
  "hubspot-records": "Companies and deals",
  "hubspot-segment": "Company segment to ICP",
  "hubspot-outcomes": "Deal outcomes",
  "stripe-outcomes": "Subscription outcomes",
  "quickbooks-profit-loss": "Monthly profit and loss",
};
