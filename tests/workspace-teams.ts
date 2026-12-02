import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { Pool } from "pg";
import { POST as acceptInvite } from "../app/team-invite/accept/[code]/route";
import { POST as manageTeam } from "../app/workspace/[brain]/team/members/route";
import {
  GET as getBrain,
  POST as changeBrain,
} from "../app/onboarding/[...path]/route";
import { migrate } from "../scripts/migrate";
import { actorForUser, identity, userSession } from "../server/auth";
import { HttpError, secret } from "../server/common";
import { pool, transaction } from "../server/db";
import { evidence } from "../server/ingestion";
import { previewTeamInvitation, workspaceTeam } from "../server/teams";
import { ensureRecord, startCompany } from "../server/website/store";

const origin = "http://127.0.0.1:4465";
type Actor = { id: string; email: string; cookie: string };
const ctx = <T extends object>(params: T) => ({
  params: Promise.resolve(params),
});
const delivered = new Map<string, string>();
const ok = (s: string) => console.log("PASS " + s);

function request(
  path: string,
  actor: Actor | null,
  body?: Record<string, unknown>,
  sender = origin,
) {
  return new NextRequest(origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      host: new URL(origin).host,
      origin: sender,
      cookie: actor?.cookie ?? "",
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function signIn(email: string): Promise<Actor> {
  const auth = identity();
  const sent = await auth.handler(
    request("/api/auth/sign-in/magic-link", null, {
      email,
      callbackURL: "/workspace",
    }),
  );
  assert.equal(sent.status, 200);
  const link = delivered.get(email);
  assert.ok(link);
  const verified = await auth.handler(new Request(link));
  const cookie = verified.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const session = await userSession(new Headers({ cookie }));
  assert.ok(session?.user.emailVerified);
  return { id: session.user.id, email, cookie };
}
async function team(
  brain: string,
  actor: Actor | null,
  body: Record<string, unknown>,
  sender = origin,
) {
  return manageTeam(
    request("/workspace/" + brain + "/team/members", actor, body, sender),
    ctx({ brain }),
  );
}
const accept = (actor: Actor | null, code: string, sender = origin) =>
  acceptInvite(
    request("/team-invite/accept/" + code, actor, {}, sender),
    ctx({ code }),
  );
const read = (brain: string, actor: Actor) =>
  getBrain(
    request("/onboarding/brains/" + brain, actor),
    ctx({ path: ["brains", brain] }),
  );
const edit = (
  brain: string,
  actor: Actor,
  action: string,
  body: Record<string, unknown>,
) =>
  changeBrain(
    request("/onboarding/brains/" + brain + "/" + action, actor, body),
    ctx({ path: ["brains", brain, action] }),
  );
function codeFrom(link: string) {
  const url = new URL(link);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, "/team-invite");
  const code = url.searchParams.get("code");
  assert.ok(code);
  return code;
}
async function invite(
  brain: string,
  owner: Actor,
  email: string,
  role: string,
) {
  const response = await team(brain, owner, {
    action: "invite",
    email,
    role,
    delivery: "link",
  });
  assert.equal(response.status, 200);
  const { result, state } = await response.json();
  assert.ok(!JSON.stringify(state).includes("token"));
  return {
    code: codeFrom(result.link),
    id: state.invitations.find(
      (i: { email: string }) => i.email === email.toLowerCase(),
    ).id,
  };
}

async function main() {
  const base = new URL(process.env.DATABASE_URL!);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))
    throw Error("Team acceptance requires local PostgreSQL.");
  const admin = new Pool({ connectionString: base.href });
  const name = "upbi_teams_" + randomUUID().replaceAll("-", "");
  const realFetch = globalThis.fetch;
  let failMail = false;
  await admin.query("CREATE DATABASE " + name);
  try {
    base.pathname = "/" + name;
    process.env.DATABASE_URL = base.href;
    process.env.UPBI_BASE_URL = origin;
    process.env.BETTER_AUTH_SECRET = secret();
    process.env.RESEND_API_KEY = "local-inbox-fixture";
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      assert.equal(
        url,
        "https://api.resend.com/emails",
        "This test only uses a local email fixture",
      );
      if (failMail) return Response.json({}, { status: 503 });
      const message = JSON.parse(String(init?.body));
      delivered.set(message.to[0], message.text.trim().split("\n").at(-1));
      return Response.json({ id: "local-fixture" });
    };
    await migrate();
    const owner = await signIn("owner@example.invalid");
    const member = await signIn("member@example.invalid");
    const partner = await signIn("partner@example.invalid");
    const brain = await transaction((db) =>
      startCompany(db, origin, actorForUser(owner.id), {
        name: "Daybreak fixture",
      }),
    );
    const other = await transaction((db) =>
      startCompany(db, origin, actorForUser(partner.id), {
        name: "Juniper fixture",
      }),
    );
    const upper = member.email.toUpperCase();
    const first = await invite(brain, owner, upper, "viewer");
    assert.equal(
      (await team(brain, null, { action: "remove", id: member.id })).status,
      401,
    );
    assert.equal(
      (
        await team(
          brain,
          owner,
          { action: "remove", id: owner.id },
          "https://other.invalid",
        )
      ).status,
      403,
    );
    assert.equal(
      (await team(brain, member, { action: "cancel", id: first.id })).status,
      404,
    );
    assert.equal(
      (
        await team(brain, owner, {
          action: "invite",
          email: partner.email,
          role: "owner",
          delivery: "link",
        })
      ).status,
      400,
    );
    assert.equal(
      (await team(other, partner, { action: "cancel", id: first.id })).status,
      404,
    );
    assert.equal(
      (
        await team(brain, owner, {
          action: "role",
          id: owner.id,
          role: "viewer",
        })
      ).status,
      404,
    );
    assert.equal(
      (await team(brain, owner, { action: "remove", id: owner.id })).status,
      404,
    );
    ok(
      "Owner-only management, protected owner, origin check and workspace isolation",
    );

    assert.equal((await accept(partner, first.code)).status, 404);
    assert.equal((await accept(null, first.code)).status, 401);
    assert.equal(
      (await accept(member, first.code, "https://other.invalid")).status,
      403,
    );
    await transaction((db) =>
      db.query('UPDATE "user" SET "emailVerified"=false WHERE id=$1', [
        member.id,
      ]),
    );
    await assert.rejects(
      transaction((db) =>
        previewTeamInvitation(
          db,
          { ...member, emailVerified: true },
          first.code,
        ),
      ),
      (e) => e instanceof HttpError && e.status === 404,
    );
    await transaction((db) =>
      db.query('UPDATE "user" SET "emailVerified"=true WHERE id=$1', [
        member.id,
      ]),
    );
    const cancelled = await invite(brain, owner, member.email, "editor");
    assert.equal((await accept(member, first.code)).status, 404);
    assert.equal(
      (await team(brain, owner, { action: "cancel", id: cancelled.id })).status,
      200,
    );
    assert.equal((await accept(member, cancelled.code)).status, 404);
    const expired = await invite(brain, owner, member.email, "viewer");
    await transaction((db) =>
      db.query(
        "UPDATE workspace_invitations SET expires_at=now()-interval '1 second' WHERE id=$1",
        [expired.id],
      ),
    );
    assert.equal((await accept(member, expired.code)).status, 404);
    ok("Verified recipient, rotated one-time link, cancellation and expiry");

    failMail = true;
    assert.equal(
      (
        await team(brain, owner, {
          action: "invite",
          email: member.email,
          role: "viewer",
          delivery: "email",
        })
      ).status,
      503,
    );
    failMail = false;
    const account = { ...owner, emailVerified: true };
    assert.equal(
      (await transaction((db) => workspaceTeam(db, brain, account))).invitations
        .length,
      0,
    );
    const sent = await team(brain, owner, {
      action: "invite",
      email: member.email,
      role: "viewer",
      delivery: "email",
    });
    assert.equal(sent.status, 200);
    const code = codeFrom(delivered.get(member.email)!);
    assert.ok(!(await sent.text()).includes(code));
    await transaction((db) =>
      db.query(
        "INSERT INTO site_workspace_status(brain,suspended) VALUES($1,true)",
        [brain],
      ),
    );
    assert.equal((await accept(member, code)).status, 404);
    await transaction((db) =>
      db.query(
        "UPDATE site_workspace_status SET suspended=false WHERE brain=$1",
        [brain],
      ),
    );
    await transaction((db) =>
      db.query(
        "INSERT INTO site_account_status(user_id,suspended) VALUES($1,true)",
        [member.id],
      ),
    );
    assert.equal((await accept(member, code)).status, 401);
    await transaction((db) =>
      db.query(
        "UPDATE site_account_status SET suspended=false WHERE user_id=$1",
        [member.id],
      ),
    );
    await transaction((db) =>
      db.query(
        "INSERT INTO website_members(brain,actor,role) VALUES($1,$2,'contributor'),($1,$3,'contributor')",
        [brain, actorForUser(member.id), actorForUser(partner.id)],
      ),
    );
    const accepted = await Promise.all([
      accept(member, code),
      accept(member, code),
    ]);
    assert.deepEqual(accepted.map((r) => r.status).sort(), [303, 404]);
    assert.equal(
      accepted.find((r) => r.status === 303)?.headers.get("location"),
      origin + "/?company=" + brain,
    );
    const members = await transaction((db) =>
      workspaceTeam(db, brain, account),
    );
    assert.deepEqual(
      members.members.map((m) => m.role),
      ["owner", "viewer"],
    );
    assert.deepEqual(members.invitations, []);
    assert.equal(
      (
        await team(brain, owner, {
          action: "invite",
          email: member.email,
          role: "editor",
          delivery: "link",
        })
      ).status,
      409,
    );
    ok(
      "Local mail, failed-delivery cleanup, concurrent acceptance and contributor upgrade",
    );

    const initial = (await (await read(brain, owner)).json()).brain;
    const contact = initial.records.find(
      (r: { id: string }) => r.id === initial.questionId,
    );
    const approved = {
      action: "approve",
      recordId: contact.id,
      revision: contact.revision,
      value: "Use the front desk.",
      source: "Owner-only handbook",
      excerpt: "Internal escalation evidence.",
    };
    assert.equal((await edit(brain, owner, "review", approved)).status, 200);
    const proposed = {
      ...approved,
      action: "suggest",
      value: "A new route.",
      source: "Partner-only note",
      excerpt: "Restricted evidence.",
    };
    assert.equal((await edit(brain, partner, "review", proposed)).status, 200);
    const privateId = await transaction(async (db) => {
      const source = await evidence(
        db,
        brain,
        "Private file",
        "Restricted handbook.",
      );
      const record = await ensureRecord(
        db,
        brain,
        "internal",
        "Fact",
        "Private fact",
        "Private answer",
        source,
        true,
      );
      await db.query(
        "UPDATE knowledge SET visibility='private' WHERE brain=$1 AND id=$2",
        [brain, record],
      );
      return record;
    });
    const viewer = (await (await read(brain, member)).json()).brain;
    assert.equal(viewer.role, "viewer");
    assert.ok(viewer.records.every((r: { approved: boolean }) => r.approved));
    assert.equal(
      viewer.records.find((r: { id: string }) => r.id === contact.id).value,
      approved.value,
    );
    assert.ok(
      ![
        proposed.source,
        proposed.value,
        approved.source,
        approved.excerpt,
        privateId,
      ].some((s) => JSON.stringify(viewer).includes(s)),
    );
    assert.equal((await edit(brain, member, "review", proposed)).status, 403);
    assert.equal(
      (
        await edit(brain, member, "rescan", {
          website: "https://example.invalid",
        })
      ).status,
      403,
    );
    assert.equal((await edit(brain, member, "next", {})).status, 403);
    ok(
      "Viewer reads approved values while private evidence, pending proposals and writes stay protected",
    );

    assert.equal(
      (
        await team(brain, owner, {
          action: "role",
          id: member.id,
          role: "editor",
        })
      ).status,
      200,
    );
    const ownSuggestion = {
      ...proposed,
      value: "Editor suggestion.",
      source: "Editor source",
    };
    assert.equal(
      (await edit(brain, member, "review", ownSuggestion)).status,
      200,
    );
    assert.equal((await edit(brain, member, "review", approved)).status, 403);
    assert.equal(
      (
        await edit(brain, member, "review", {
          ...proposed,
          recordId: privateId,
        })
      ).status,
      404,
    );
    assert.equal((await edit(brain, member, "grant", {})).status, 403);
    const editor = (await (await read(brain, member)).json()).brain;
    assert.equal(editor.role, "editor");
    assert.ok(JSON.stringify(editor).includes(ownSuggestion.source));
    assert.ok(!JSON.stringify(editor).includes(proposed.source));
    await transaction((db) =>
      db.query(
        "UPDATE sources SET active=false WHERE brain=$1 AND id=(SELECT source_id FROM knowledge WHERE brain=$1 AND id=$2)",
        [brain, contact.id],
      ),
    );
    const afterWithdrawal = (await (await read(brain, member)).json()).brain;
    assert.ok(
      !afterWithdrawal.records.some((r: { id: string }) => r.id === contact.id),
    );
    assert.equal(
      (await edit(brain, member, "review", ownSuggestion)).status,
      404,
    );
    assert.equal(
      (
        await team(brain, member, {
          action: "role",
          id: member.id,
          role: "owner",
        })
      ).status,
      404,
    );
    assert.ok(
      JSON.stringify((await (await read(brain, owner)).json()).brain).includes(
        ownSuggestion.value,
      ),
    );
    assert.equal(
      (
        await team(brain, owner, {
          action: "role",
          id: member.id,
          role: "viewer",
        })
      ).status,
      200,
    );
    assert.equal((await edit(brain, member, "review", proposed)).status, 403);
    assert.equal(
      (await team(brain, owner, { action: "remove", id: member.id })).status,
      200,
    );
    assert.equal((await read(brain, member)).status, 404);
    assert.equal((await edit(brain, member, "review", proposed)).status, 404);
    assert.equal((await accept(member, code)).status, 404);
    assert.equal((await read(other, partner)).status, 200);
    ok(
      "Editor proposal, owner-only approval and grants, role downgrade and immediate removal in the same session",
    );
  } finally {
    globalThis.fetch = realFetch;
    await pool().end();
    try {
      await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
    } finally {
      await admin.end();
    }
  }
}
main().catch((error: Error) => {
  console.error(error);
  process.exitCode = 1;
});
