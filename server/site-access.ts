import { type Db, transaction } from "./db";
import { forbidden, unavailable, hash, id } from "./common";
import { userSession, actorForUser } from "./auth";

export async function audit(
  db: Db,
  actor: string,
  operation: string,
  target: string,
) {
  await db.query(
    "INSERT INTO site_audit(actor,operation,target) VALUES($1,$2,$3)",
    [actor, operation, target],
  );
}
export async function currentUser(headers: Headers) {
  const session = await userSession(headers);
  if (!session) return null;
  const suspended = await transaction(
    (db) =>
      db.query(
        "SELECT 1 FROM site_account_status WHERE user_id=$1 AND suspended",
        [session.user.id],
      ),
    true,
  );
  if (suspended.rowCount) throw forbidden();
  return session.user;
}
export async function adminRole(
  db: Db,
  user: { id: string; email: string; emailVerified: boolean },
) {
  const expected = process.env.UPBI_FIRST_ADMIN_EMAIL?.trim().toLowerCase();
  if (expected && user.emailVerified && user.email.toLowerCase() === expected) {
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtext('upbi-bootstrap-admin'))",
    );
    const added = await db.query(
      "INSERT INTO site_admins(user_id) SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM site_admins) ON CONFLICT DO NOTHING RETURNING user_id",
      [user.id],
    );
    if (added.rowCount) await audit(db, user.id, "bootstrap admin", user.id);
  }
  return !!(
    await db.query("SELECT 1 FROM site_admins WHERE user_id=$1", [user.id])
  ).rowCount;
}
export async function actorIdentity(headers: Headers, legacyCookie?: string) {
  const user = await currentUser(headers);
  return user
    ? actorForUser(user.id)
    : legacyCookie
      ? hash(legacyCookie)
      : null;
}
export async function adoptMemberships(
  db: Db,
  userId: string,
  legacyCookie: string,
) {
  const old = hash(legacyCookie),
    actor = actorForUser(userId);
  const bound = await db.query(
    "INSERT INTO account_adoptions(legacy_actor,user_id) VALUES($1,$2) ON CONFLICT (legacy_actor) DO UPDATE SET user_id=EXCLUDED.user_id WHERE account_adoptions.user_id=EXCLUDED.user_id RETURNING user_id",
    [old, userId],
  );
  if (!bound.rowCount) throw forbidden();
  const rows = (
    await db.query(
      "SELECT brain FROM website_members WHERE actor=$1 ORDER BY brain FOR UPDATE",
      [old],
    )
  ).rows;
  for (const { brain } of rows) {
    const existing = (
      await db.query(
        "SELECT role FROM website_members WHERE brain=$1 AND actor=$2",
        [brain, actor],
      )
    ).rows[0];
    if (existing) {
      await db.query(
        "UPDATE website_members SET role='contributor' WHERE brain=$1 AND actor=$2 AND role='owner' AND EXISTS(SELECT 1 FROM website_members WHERE brain=$1 AND actor=$3 AND role='owner')",
        [brain, actor, old],
      );
      const previous = (
        await db.query(
          "DELETE FROM website_members WHERE brain=$1 AND actor=$2 RETURNING role",
          [brain, old],
        )
      ).rows[0];
      if (previous?.role === "owner")
        await db.query(
          "UPDATE website_members SET role='owner' WHERE brain=$1 AND actor=$2",
          [brain, actor],
        );
    } else
      await db.query(
        "UPDATE website_members SET actor=$3 WHERE brain=$1 AND actor=$2",
        [brain, old, actor],
      );
    await db.query(
      "UPDATE website_findings SET actor=$3 WHERE brain=$1 AND actor=$2",
      [brain, old, actor],
    );
    await audit(db, actor, "adopt browser membership", brain);
  }
  return rows.length;
}
export async function requireOwner(db: Db, brain: string, actor: string) {
  const q = await db.query(
    "SELECT 1 FROM website_members m WHERE brain=$1 AND actor=$2 AND role='owner' AND NOT EXISTS(SELECT 1 FROM site_workspace_status s WHERE s.brain=m.brain AND s.suspended)",
    [brain, actor],
  );
  if (!q.rowCount) throw unavailable();
}
export async function supportAccess(db: Db, adminId: string, brain: string) {
  const result = await db.query(
    "SELECT id,expires_at FROM site_support_access WHERE brain=$1 AND admin_id=$2 AND revoked_at IS NULL AND expires_at>now() AND EXISTS(SELECT 1 FROM site_admins WHERE user_id=$2) ORDER BY expires_at DESC LIMIT 1",
    [brain, adminId],
  );
  if (!result.rowCount) throw forbidden();
  await audit(db, adminId, "read approved support view", brain);
  return result.rows[0];
}
export async function grantSupport(
  db: Db,
  brain: string,
  actor: string,
  adminId: string,
  minutes: number,
  reason: string,
) {
  await requireOwner(db, brain, actor);
  if (
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > 120 ||
    !reason.trim() ||
    reason.length > 500
  )
    throw forbidden();
  if (
    !(await db.query("SELECT 1 FROM site_admins WHERE user_id=$1", [adminId]))
      .rowCount
  )
    throw unavailable();
  const key = id();
  await db.query(
    "INSERT INTO site_support_access(id,brain,admin_id,owner_actor,reason,expires_at) VALUES($1,$2,$3,$4,$5,now()+$6*interval '1 minute')",
    [key, brain, adminId, actor, reason.trim(), minutes],
  );
  await audit(db, actor, "grant time-limited support", brain);
  return key;
}
