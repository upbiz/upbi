import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { actorForUser } from "../server/auth/settings";
import { pool, transaction } from "../server/db";
import { migrate } from "../scripts/migrate";
import {
  bundledDemos,
  changeDemo,
  demoPreview,
  publicDemos,
} from "../server/demo-content";
import {
  acceptDemo,
  createDemoLink,
  revokeDemoLink,
  sharedDemo,
} from "../server/demo-content/links";
import { snapshot } from "../server/website/store";

async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  const cluster = new Pool({ connectionString: url.href });
  const name = "upbi_demos_" + randomUUID().replaceAll("-", "");
  await cluster.query("CREATE DATABASE " + name);
  url.pathname = "/" + name;
  process.env.DATABASE_URL = url.href;
  const origin = "http://127.0.0.1:4393";
  const admin = {
    id: "demo-admin",
    email: "admin@example.invalid",
    emailVerified: true,
  };
  const guest = {
    id: "guest",
    email: "guest@example.invalid",
    emailVerified: true,
  };
  try {
    await migrate();
    await pool().query("INSERT INTO site_admins(user_id) VALUES($1)", [
      admin.id,
    ]);
    const [local, saas] = await transaction(publicDemos, true);
    assert.equal(local.fields.length, 383);
    assert.equal(saas.fields.length, 393);
    const draft = {
      ...saas,
      id: "preview-example",
      name: "Unlisted example",
      website: "preview.example",
    };
    await assert.rejects(
      () =>
        transaction((db) =>
          changeDemo(db, guest, {
            action: "save",
            id: draft.id,
            revision: 0,
            demo: draft,
          }),
        ),
      { status: 403 },
    );
    assert.ok(
      (
        await transaction((db) =>
          changeDemo(db, admin, {
            action: "save",
            id: draft.id,
            revision: 0,
            demo: draft,
          }),
        )
      ).some((d) => d.status === "Draft"),
    );
    assert.ok(
      !(await transaction(publicDemos, true)).some((d) => d.id === draft.id),
    );
    await assert.rejects(
      () => transaction((db) => demoPreview(db, guest, draft.id)),
      { status: 403 },
    );
    const link = await transaction((db) =>
      createDemoLink(db, admin, draft.id, origin),
    );
    const token = new URL(link).pathname.split("/").at(-1)!;
    await transaction((db) =>
      changeDemo(db, admin, {
        action: "save",
        id: draft.id,
        revision: 1,
        demo: { ...draft, name: "Revised private draft" },
      }),
    );
    assert.equal((await sharedDemo(token)).name, "Unlisted example");
    await assert.rejects(
      () =>
        transaction((db) =>
          acceptDemo(db, token, { ...guest, emailVerified: false }, origin),
        ),
      { status: 403 },
    );
    const brain = await transaction((db) =>
      acceptDemo(db, token, guest, origin),
    );
    assert.equal(
      await transaction((db) => acceptDemo(db, token, guest, origin)),
      brain,
    );
    const view = await transaction(
      (db) => snapshot(db, brain, actorForUser(guest.id)),
      true,
    );
    const fields = view.records.filter((record) => record.catalogPath);
    assert.equal(fields.length, 393);
    assert.ok(
      fields.every(
        (item) => !item.approved && item.findings[0].status === "pending",
      ),
    );
    assert.equal(view.grants.length, 0);
    assert.equal(
      (
        await pool().query(
          "SELECT count(*)::int AS n FROM work_proposals WHERE brain=$1 AND status='pending'",
          [brain],
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      () =>
        transaction((db) => snapshot(db, brain, actorForUser("other")), true),
      { status: 404 },
    );
    const {
      rows: [share],
    } = await pool().query("SELECT id FROM demo_share_links WHERE demo_id=$1", [
      draft.id,
    ]);
    await transaction((db) => revokeDemoLink(db, admin, share.id));
    await assert.rejects(() => sharedDemo(token), { status: 404 });
    await assert.rejects(
      () =>
        transaction((db) =>
          changeDemo(db, admin, {
            action: "publish",
            id: draft.id,
            revision: 1,
          }),
        ),
      { status: 409 },
    );
    await transaction((db) =>
      changeDemo(db, admin, { action: "publish", id: draft.id, revision: 2 }),
    );
    assert.equal(
      (await transaction(publicDemos, true)).find(
        (demo) => demo.id === draft.id,
      )?.name,
      "Revised private draft",
    );
    assert.equal(bundledDemos.length, 2);
    console.log(
      "PASS demo editor authorization, unpublished versioned shares, invite acceptance and owner isolation, source and Skill review, stale edits, revocation and publishing",
    );
  } finally {
    await pool().end();
    await cluster.query("DROP DATABASE " + name);
    await cluster.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
