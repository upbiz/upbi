import { transaction, type Db } from "@/server/db";
import {
  adminRole,
  audit,
  currentUser,
  supportAccess,
} from "@/server/site-access";
import {
  forbidden,
  hash,
  invalid,
  secret,
  unavailable,
  bad,
} from "@/server/common";
import { sendAccountEmail } from "@/server/auth/mail";
import { json, problem } from "@/server/http";
import { limitedJson, sameOrigin } from "@/server/requests";
import { z } from "zod";
async function state(db: Db, userId: string) {
  const accounts = (
    await db.query(
      'SELECT u.id,u.email,coalesce(s.suspended,false) AS suspended FROM "user" u LEFT JOIN site_account_status s ON s.user_id=u.id ORDER BY u."createdAt" DESC LIMIT 250',
    )
  ).rows;
  const workspaces = (
    await db.query(
      "SELECT b.brain AS id,coalesce(s.suspended,false) AS suspended FROM website_brains b LEFT JOIN site_workspace_status s ON s.brain=b.brain ORDER BY started_at DESC LIMIT 250",
    )
  ).rows;
  const audit = (
    await db.query(
      "SELECT actor,operation,target,created_at FROM site_audit ORDER BY seq DESC LIMIT 100",
    )
  ).rows;
  const access = (
    await db.query(
      "SELECT id,brain,expires_at,reason FROM site_support_access WHERE admin_id=$1 AND expires_at>now() AND revoked_at IS NULL",
      [userId],
    )
  ).rows;
  return { accounts, workspaces, audit, access };
}
async function handle(req: Request) {
  try {
    const user = await currentUser(req.headers);
    if (!user) throw invalid();
    if (req.method === "POST") sameOrigin(req);
    const body = req.method === "POST" ? await limitedJson(req) : null;
    let invitation: { email: string; token: string } | undefined;
    const result = await transaction(async (db) => {
      if (!(await adminRole(db, user))) throw forbidden();
      if (!body) return state(db, user.id);
      let outcome: unknown = {};
      if (body.action === "inspect") {
        await supportAccess(db, user.id, body.brain);
        if (
          (
            await db.query(
              "SELECT 1 FROM site_workspace_status WHERE brain=$1 AND suspended",
              [body.brain],
            )
          ).rowCount
        )
          throw forbidden();
        const records = (
          await db.query(
            "SELECT w.id,w.label,k.data AS value,k.revision FROM website_records w JOIN knowledge k ON k.brain=w.brain AND k.id=w.id WHERE w.brain=$1 AND k.approved AND k.visibility='grantable'",
            [body.brain],
          )
        ).rows;
        const items = (
          await db.query(
            "SELECT id,title,value,revision FROM work_items WHERE brain=$1 AND visibility='company' AND NOT retired AND cardinality(source_refs)=0 AND cardinality(record_refs)=0",
            [body.brain],
          )
        ).rows;
        outcome = { brain: body.brain, records: [...records, ...items] };
      } else if (body.action === "account" || body.action === "workspace") {
        if (typeof body.suspended !== "boolean" || typeof body.id !== "string")
          throw bad();
        if (body.action === "account") {
          if (body.id === user.id) throw forbidden();
          if (
            !(await db.query('SELECT 1 FROM "user" WHERE id=$1', [body.id]))
              .rowCount
          )
            throw unavailable();
          await db.query(
            "INSERT INTO site_account_status VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET suspended=EXCLUDED.suspended",
            [body.id, body.suspended],
          );
        } else {
          if (
            !(
              await db.query("SELECT 1 FROM website_brains WHERE brain=$1", [
                body.id,
              ])
            ).rowCount
          )
            throw unavailable();
          await db.query(
            "INSERT INTO site_workspace_status VALUES($1,$2) ON CONFLICT(brain) DO UPDATE SET suspended=EXCLUDED.suspended",
            [body.id, body.suspended],
          );
        }
        await audit(
          db,
          user.id,
          (body.suspended ? "suspend " : "restore ") + body.action,
          body.id,
        );
      } else if (body.action === "invite") {
        const email = z.email().max(254).parse(body.email).toLowerCase(),
          token = secret();
        await db.query(
          "INSERT INTO site_invitations(token_hash,email,issuer,expires_at) VALUES($1,$2,$3,now()+interval '7 days')",
          [hash(token), email, user.id],
        );
        await audit(db, user.id, "invite user", email);
        invitation = { email, token };
        outcome = { invited: email };
      } else throw bad();
      return { result: outcome, state: await state(db, user.id) };
    });
    if (invitation) {
      const { email, token } = invitation;
      try {
        await sendAccountEmail(
          email,
          "Your UPBI invitation",
          "You have been invited to this UPBI installation. Sign in with this email to accept within seven days.\n\n" +
            new URL("/invite?code=" + token, process.env.UPBI_BASE_URL).href,
        );
      } catch (e) {
        await transaction((db) =>
          db.query(
            "DELETE FROM site_invitations WHERE token_hash=$1 AND accepted_at IS NULL",
            [hash(token)],
          ),
        );
        throw e;
      }
    }
    return json(result);
  } catch (e) {
    return problem(e);
  }
}
export { handle as GET, handle as POST };
