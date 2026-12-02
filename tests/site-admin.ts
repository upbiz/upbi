import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool, transaction } from "../server/db";
import {
  adminRole,
  audit,
  grantSupport,
  supportAccess,
} from "../server/site-access";
import { startCompany } from "../server/website/store";
import { actorForUser } from "../server/auth";
import {
  connectorRequests,
  reviewConnectorRequest,
  submitConnectorRequest,
} from "../server/connections/requests";
const rollback = new Error("rollback isolated admin fixture");
async function main() {
  const host = new URL(process.env.DATABASE_URL!).hostname;
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(host));
  await transaction(async (db) => {
    const email = "test-" + randomUUID() + "@example.org",
      admin = { id: randomUUID(), email, emailVerified: false };
    if ((await db.query("SELECT 1 FROM site_admins LIMIT 1")).rowCount)
      throw new Error(
        "Run the site-admin check in an empty local test database.",
      );
    process.env.UPBI_FIRST_ADMIN_EMAIL = email;
    assert.equal(await adminRole(db, admin), false);
    assert.equal(
      await adminRole(db, {
        ...admin,
        email: "different@example.org",
        emailVerified: true,
      }),
      false,
    );
    admin.emailVerified = true;
    assert.equal(await adminRole(db, admin), true);
    const ownerId = randomUUID(),
      owner = actorForUser(ownerId),
      url = "http://127.0.0.1:4399";
    const a = await startCompany(db, url, owner, {
      name: "Support permission fixture",
    });
    const b = await startCompany(db, url, owner, { name: "Other business" });
    const request = {
      brain: a,
      name: "  Fixture CRM  ".trim(),
      useCase: "Import closed opportunity outcomes.",
    };
    await assert.rejects(submitConnectorRequest(db, randomUUID(), request), {
      status: 404,
    });
    assert.deepEqual(await submitConnectorRequest(db, ownerId, request), {
      submitted: true,
    });
    assert.deepEqual(
      await submitConnectorRequest(db, ownerId, {
        ...request,
        name: "fixture crm",
      }),
      { submitted: false },
    );
    await assert.rejects(
      connectorRequests(db, {
        id: ownerId,
        email: "owner@example.org",
        emailVerified: true,
      }),
      { status: 404 },
    );
    const inbox = await connectorRequests(db, admin);
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].use_case, request.useCase);
    await reviewConnectorRequest(db, admin, inbox[0].id);
    assert.ok((await connectorRequests(db, admin))[0].reviewed_at);
    await assert.rejects(() => supportAccess(db, admin.id, a));
    await assert.rejects(() =>
      grantSupport(db, a, "other-owner", admin.id, 15, "View approved facts"),
    );
    const grant = await grantSupport(
      db,
      a,
      owner,
      admin.id,
      15,
      "View approved facts",
    );
    assert.ok(await supportAccess(db, admin.id, a));
    await assert.rejects(() => supportAccess(db, admin.id, b));
    await db.query(
      "UPDATE site_support_access SET expires_at=now()-interval '1 second' WHERE id=$1",
      [grant],
    );
    await assert.rejects(() => supportAccess(db, admin.id, a));
    const second = await grantSupport(
      db,
      a,
      owner,
      admin.id,
      5,
      "One more review",
    );
    await db.query(
      "UPDATE site_support_access SET revoked_at=now() WHERE id=$1",
      [second],
    );
    await assert.rejects(() => supportAccess(db, admin.id, a));
    await audit(db, owner, "revoke support", a);
    assert.equal(
      (
        await db.query(
          "SELECT * FROM site_audit WHERE target=$1 AND operation='read approved support view'",
          [a],
        )
      ).rowCount,
      1,
    );
    throw rollback;
  }).catch((e) => {
    if (e !== rollback) throw e;
  });
  console.log(
    "PASS verified first admin, owner-only timed access to one brain, expiry, revocation and audit.",
  );
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
