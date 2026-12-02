import { actorForUser, siteOrigin } from "./auth/settings";
import { sendAccountEmail } from "./auth/mail";
import {
  bad,
  forbidden,
  hash,
  HttpError,
  id,
  secret,
  unavailable,
} from "./common";
import { type Db, lockBrain, transaction } from "./db";
import { audit, requireOwner } from "./site-access";

export type InviteRole = "viewer" | "editor";
type Account = { id: string; email: string; emailVerified: boolean };
export type TeamState = {
  name: string;
  members: { id: string; email: string; role: InviteRole | "owner" }[];
  invitations: {
    id: string;
    email: string;
    role: InviteRole;
    expiresAt: string;
  }[];
};

function inviteRole(value: unknown): InviteRole {
  if (value === "viewer" || value === "editor") return value;
  throw bad();
}

function emailAddress(value: unknown) {
  if (typeof value !== "string") throw bad();
  const email = value.trim().toLowerCase();
  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    /[\x00-\x1f\x7f]/.test(email)
  ) {
    throw new HttpError(400, "invalid_email", "Enter a valid email address.");
  }
  return email;
}

async function ownerAccess(db: Db, brain: string, user: Account) {
  const actor = actorForUser(user.id);
  await requireOwner(db, brain, actor);
  if (!user.emailVerified)
    throw new HttpError(
      403,
      "verification_required",
      "Verify your account email to manage the team.",
    );
  return actor;
}

export async function workspaceTeam(
  db: Db,
  brain: string,
  user: Account,
): Promise<TeamState> {
  await ownerAccess(db, brain, user);
  const {
    rows: [workspace],
  } = await db.query<{ name: string }>("SELECT name FROM brains WHERE id=$1", [
    brain,
  ]);
  const { rows: members } = await db.query<TeamState["members"][number]>(
    `SELECT u.id,u.email,m.role FROM website_members m JOIN "user" u ON u.id=m.member_user_id
     WHERE m.brain=$1 AND m.role IN ('editor','viewer') ORDER BY lower(u.email),u.id`,
    [brain],
  );
  const { rows } = await db.query<{
    id: string;
    email: string;
    role: InviteRole;
    expires_at: Date;
  }>(
    `SELECT id,email,role,expires_at FROM workspace_invitations WHERE brain=$1 AND
     accepted_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp() ORDER BY created_at DESC`,
    [brain],
  );
  return {
    name: workspace.name,
    members: [{ id: user.id, email: user.email, role: "owner" }, ...members],
    invitations: rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      expiresAt: r.expires_at.toISOString(),
    })),
  };
}

export async function createTeamInvitation(
  db: Db,
  brain: string,
  user: Account,
  address: unknown,
  proposedRole: unknown,
) {
  await lockBrain(db, brain);
  const actor = await ownerAccess(db, brain, user);
  const email = emailAddress(address),
    role = inviteRole(proposedRole);
  if (
    email === user.email.toLowerCase() ||
    (
      await db.query(
        `SELECT 1 FROM website_members m JOIN "user" u ON u.id=m.member_user_id
     WHERE m.brain=$1 AND m.role IN ('editor','viewer') AND lower(u.email)=$2`,
        [brain, email],
      )
    ).rowCount
  )
    throw new HttpError(
      409,
      "already_member",
      "This person already belongs to the team.",
    );
  const invitationId = id(),
    token = secret();
  await db.query(
    "UPDATE workspace_invitations SET revoked_at=now() WHERE brain=$1 AND email=$2 AND accepted_at IS NULL AND revoked_at IS NULL",
    [brain, email],
  );
  const {
    rows: [workspace],
  } = await db.query<{ name: string }>(
    `INSERT INTO workspace_invitations(id,brain,email,role,token_hash,invited_by,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '7 days')
     RETURNING (SELECT name FROM brains WHERE id=workspace_invitations.brain) AS name`,
    [invitationId, brain, email, role, hash(token), actor],
  );
  await audit(db, actor, "invite team " + role, brain);
  return { id: invitationId, token, email, role, name: workspace.name };
}

export async function inviteToWorkspace(
  brain: string,
  user: Account,
  address: unknown,
  role: unknown,
  delivery: unknown,
  mail = sendAccountEmail,
) {
  const origin = siteOrigin();
  if (!origin)
    throw new HttpError(
      503,
      "origin_required",
      "Configure the public workspace URL to create an invitation.",
    );
  if (delivery !== "email" && delivery !== "link") throw bad();
  const invitation = await transaction((db) =>
    createTeamInvitation(db, brain, user, address, role),
  );
  const url = new URL("/team-invite", origin);
  url.searchParams.set("code", invitation.token);
  if (delivery === "link") return { link: url.href };
  try {
    await mail(
      invitation.email,
      "Join a workspace on UPBI",
      "You have been invited to join " +
        invitation.name +
        " on UPBI as " +
        (invitation.role === "editor" ? "an editor" : "a viewer") +
        ". Sign in with this email address to accept. The invitation expires in seven days.\n\n" +
        url.href,
    );
  } catch {
    await transaction(async (db) => {
      await lockBrain(db, brain);
      await db.query(
        "UPDATE workspace_invitations SET revoked_at=now() WHERE brain=$1 AND id=$2 AND accepted_at IS NULL AND revoked_at IS NULL",
        [brain, invitation.id],
      );
    });
    throw new HttpError(
      503,
      "delivery_failed",
      "Email delivery failed. Create an invitation link or try sending again.",
    );
  }
  return {};
}

const activeInvite = `SELECT i.id,i.brain,i.role,b.name FROM workspace_invitations i
  JOIN brains b ON b.id=i.brain JOIN "user" u ON u.id=$3 AND u."emailVerified" AND lower(u.email)=i.email
  WHERE i.token_hash=$1 AND i.email=$2 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp()
    AND EXISTS(SELECT 1 FROM website_members m WHERE m.brain=i.brain AND m.actor=i.invited_by AND m.role='owner')
    AND NOT EXISTS(SELECT 1 FROM site_workspace_status s WHERE s.brain=i.brain AND s.suspended)
    AND NOT EXISTS(SELECT 1 FROM site_account_status s WHERE s.user_id=u.id AND s.suspended)`;

export async function previewTeamInvitation(
  db: Db,
  user: Account,
  token: unknown,
) {
  if (
    !user.emailVerified ||
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  )
    throw unavailable();
  const { rows } = await db.query<{
    id: string;
    brain: string;
    role: InviteRole;
    name: string;
  }>(activeInvite, [hash(token), user.email.toLowerCase(), user.id]);
  if (!rows[0]) throw unavailable();
  return rows[0];
}

export async function acceptTeamInvitation(
  db: Db,
  user: Account,
  token: unknown,
) {
  const preview = await previewTeamInvitation(db, user, token);
  await lockBrain(db, preview.brain);
  // Re-read after waiting for a resend, cancellation or concurrent acceptance.
  const invite = await previewTeamInvitation(db, user, token);
  const actor = actorForUser(user.id);
  const inserted = await db.query(
    `INSERT INTO website_members(brain,actor,member_user_id,role) VALUES($1,$2,$3,$4)
     ON CONFLICT(brain,actor) DO UPDATE SET member_user_id=EXCLUDED.member_user_id,role=EXCLUDED.role,
       challenge=NULL,challenge_expires=NULL WHERE website_members.role='contributor' RETURNING actor`,
    [invite.brain, actor, user.id, invite.role],
  );
  if (!inserted.rowCount) throw forbidden();
  await db.query(
    "UPDATE workspace_invitations SET accepted_at=now() WHERE id=$1",
    [invite.id],
  );
  await audit(db, actor, "join team as " + invite.role, invite.brain);
  return invite.brain;
}

export async function changeTeam(
  db: Db,
  brain: string,
  user: Account,
  input: Record<string, unknown>,
) {
  await lockBrain(db, brain);
  const actor = await ownerAccess(db, brain, user);
  if (typeof input.id !== "string" || input.id.length > 160) throw bad();
  let count: number | null;
  switch (input.action) {
    case "cancel":
      count = (
        await db.query(
          "UPDATE workspace_invitations SET revoked_at=now() WHERE brain=$1 AND id=$2 AND accepted_at IS NULL AND revoked_at IS NULL",
          [brain, input.id],
        )
      ).rowCount;
      break;
    case "role":
      count = (
        await db.query(
          "UPDATE website_members SET role=$3 WHERE brain=$1 AND member_user_id=$2 AND role IN ('editor','viewer')",
          [brain, input.id, inviteRole(input.role)],
        )
      ).rowCount;
      break;
    case "remove":
      count = (
        await db.query(
          "DELETE FROM website_members WHERE brain=$1 AND member_user_id=$2 AND role IN ('editor','viewer')",
          [brain, input.id],
        )
      ).rowCount;
      break;
    default:
      throw bad();
  }
  if (!count) throw unavailable();
  await audit(
    db,
    actor,
    "team " + input.action + (input.action === "role" ? " " + input.role : ""),
    brain,
  );
}
