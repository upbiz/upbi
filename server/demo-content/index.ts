import { z } from "zod";
import { bad, forbidden, HttpError, unavailable } from "../common";
import type { Db } from "../db";
import { adminRole, audit } from "../site-access";
import { demoId, demoSchema, type DemoDefinition } from "@/ui/demo-schema";
import local from "./local.json";
import saas from "./saas.json";

export const bundledDemos = [demoSchema.parse(local), demoSchema.parse(saas)];
const originals = new Map(bundledDemos.map((demo) => [demo.id, demo]));
type Admin = Parameters<typeof adminRole>[1];
type Saved = {
  id: string;
  draft: DemoDefinition;
  published: DemoDefinition | null;
  revision: number;
  published_revision: number | null;
};
export type DemoEdit = {
  demo: DemoDefinition;
  revision: number;
  status: "Published" | "Draft" | "Unpublished changes";
};
export async function requireDemoAdmin(db: Db, user: Admin) {
  if (!(await adminRole(db, user))) throw forbidden();
}
export async function publicDemos(db: Db) {
  const rows = (
    await db.query<{ id: string; published: DemoDefinition }>(
      "SELECT id,published FROM demo_workspaces WHERE published IS NOT NULL ORDER BY id",
    )
  ).rows;
  const published = new Map(rows.map((row) => [row.id, row.published]));
  return [
    ...bundledDemos.map((demo) => published.get(demo.id) ?? demo),
    ...rows.filter((row) => !originals.has(row.id)).map((row) => row.published),
  ];
}
export async function listDemoEdits(db: Db, user: Admin): Promise<DemoEdit[]> {
  await requireDemoAdmin(db, user);
  const rows = (
    await db.query<Saved>("SELECT * FROM demo_workspaces ORDER BY id")
  ).rows;
  const edits = new Map<string, DemoEdit>(
    bundledDemos.map((demo) => [
      demo.id,
      { demo, revision: 0, status: "Published" },
    ]),
  );
  for (const row of rows)
    edits.set(row.id, {
      demo: row.draft,
      revision: row.revision,
      status:
        row.published_revision === row.revision
          ? "Published"
          : row.published || originals.has(row.id)
            ? "Unpublished changes"
            : "Draft",
    });
  return [...edits.values()];
}
export async function demoPreview(db: Db, user: Admin, id: string) {
  const row = (await listDemoEdits(db, user)).find(
    (edit) => edit.demo.id === id,
  );
  if (!row) throw unavailable();
  return row.demo;
}
const input = z.strictObject({
  action: z.enum(["save", "publish"]),
  id: demoId,
  revision: z.number().int().nonnegative(),
  demo: z.unknown().optional(),
});
const conflict = (message: string) =>
  new HttpError(409, "demo_conflict", message);
export async function changeDemo(db: Db, user: Admin, body: unknown) {
  await requireDemoAdmin(db, user);
  const request = input.safeParse(body);
  if (!request.success) throw bad();
  const { action, id, revision, demo } = request.data;
  await db.query("SELECT pg_advisory_xact_lock(hashtext('upbi-demo-content'))");
  const prior = (
    await db.query<Saved>("SELECT * FROM demo_workspaces WHERE id=$1", [id])
  ).rows[0];
  if ((prior?.revision ?? 0) !== revision)
    throw conflict("This demo changed. Reload the editor before saving.");
  if (action === "save") {
    const parsed = demoSchema.safeParse(demo);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new HttpError(
        400,
        "invalid_demo",
        issue.path.join(".") + " — " + issue.message,
      );
    }
    if (parsed.data.id !== id) throw bad();
    await db.query(
      `INSERT INTO demo_workspaces(id,draft,revision) VALUES($1,$2,1)
      ON CONFLICT (id) DO UPDATE SET draft=EXCLUDED.draft,revision=demo_workspaces.revision+1,updated_at=now()`,
      [id, JSON.stringify(parsed.data)],
    );
    await audit(db, user.id, "save demo draft", id);
  } else {
    if (!prior) throw unavailable();
    if (
      (await publicDemos(db)).some(
        (published) =>
          published.id !== id && published.website === prior.draft.website,
      )
    )
      throw conflict(
        "Another published demo already uses this sample website.",
      );
    await db.query(
      "UPDATE demo_workspaces SET published=draft,published_revision=revision,updated_at=now() WHERE id=$1",
      [id],
    );
    await audit(db, user.id, "publish demo", id);
  }
  return listDemoEdits(db, user);
}
