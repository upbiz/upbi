import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { generateKeyPair, SignJWT, createLocalJWKSet, exportJWK } from "jose";
import { migrate } from "../scripts/migrate";
import { pool, transaction } from "../server/db";
import { snapshot, startCompany } from "../server/website/store";
import {
  identity,
  actorForUser,
  userSession,
  resourceAccess,
} from "../server/auth";
import {
  grantOptions,
  registerAssistant,
  decideConsent,
  revokeConsent,
  verifiedRequest,
} from "../server/auth/consent";
import { linkOpenAIUser, verifiedOpenAIIdentity } from "../server/auth/openai";
import { configureSocialFixtures, verifySocialLogins } from "./social-login";

async function main() {
  const dbUrl = new URL(process.env.DATABASE_URL!);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(dbUrl.hostname))
    throw Error("Identity acceptance requires local PostgreSQL.");
  const admin = new Pool({ connectionString: dbUrl.href });
  const name = "upbi_identity_" + randomUUID().replaceAll("-", "");
  const origin = "http://127.0.0.1:4397";
  const email = "owner-" + randomUUID() + "@example.invalid";
  let emailedLink = "";
  const realFetch = globalThis.fetch;
  await admin.query("CREATE DATABASE " + name);
  try {
    dbUrl.pathname = "/" + name;
    process.env.DATABASE_URL = dbUrl.href;
    process.env.UPBI_BASE_URL = origin;
    process.env.BETTER_AUTH_SECRET = randomBytes(40).toString("base64url");
    process.env.RESEND_API_KEY = "local-delivery-fixture";
    process.env.OPENAI_SIGNIN_CLIENT_ID = "fixture-client";
    configureSocialFixtures();
    delete process.env.OPENAI_SIGNIN_CLIENT_SECRET;
    const openai = "https://auth.openai.com";
    const keys = await generateKeyPair("RS256");
    const jwk = {
      ...(await exportJWK(keys.publicKey)),
      kid: "fixture",
      alg: "RS256",
    };
    let openaiToken = "";
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === openai + "/.well-known/openid-configuration")
        return Response.json({
          issuer: openai,
          authorization_endpoint: openai + "/authorize",
          token_endpoint: openai + "/token",
          jwks_uri: openai + "/keys",
        });
      if (url === openai + "/keys") return Response.json({ keys: [jwk] });
      if (url === openai + "/token") {
        const body = new URLSearchParams(String(init?.body));
        assert.equal(body.get("client_id"), "fixture-client");
        assert.equal(
          body.get("redirect_uri"),
          origin + "/api/auth/siwc/callback",
        );
        assert.ok(body.get("code_verifier"));
        return Response.json({ id_token: openaiToken, token_type: "Bearer" });
      }
      if (url === "https://api.resend.com/emails") {
        const message = JSON.parse(String(init?.body));
        assert.equal(message.to[0], email);
        emailedLink = message.text.split("\n\n")[1];
        return Response.json({ id: "fixture" });
      }
      return realFetch(input, init);
    };
    await migrate();
    const auth = identity();
    async function signIn() {
      const issued = await auth.handler(
        new Request(origin + "/api/auth/sign-in/magic-link", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ email, callbackURL: "/workspace" }),
        }),
      );
      assert.equal(
        issued.status,
        200,
        "Email delivery fixture should have received a real sign-in link",
      );
      assert.ok(emailedLink);
      const verified = await auth.handler(new Request(emailedLink));
      const cookie = verified.headers
        .getSetCookie()
        .map((s) => s.split(";")[0])
        .join("; ");
      assert.ok(cookie.includes("session_token"));
      const headers = new Headers({ cookie, origin });
      const session = await userSession(headers);
      assert.ok(session?.user.emailVerified);
      return { session, headers };
    }
    const first = await signIn(),
      next = await signIn();
    assert.equal(first.session.user.id, next.session.user.id);
    assert.notEqual(first.session.session.id, next.session.session.id);
    const actor = actorForUser(first.session.user.id);
    const brain = await transaction((db) =>
      startCompany(db, origin, actor, { name: "Owner acceptance" }),
    );
    const options = await grantOptions(actor);
    assert.equal(
      options[0]?.records.length,
      1,
      "Only the approved fixture record can be selected",
    );
    assert.equal(options[0].records[0].privateSource, true);
    const record = options[0].records[0].id;
    const callback = "https://claude.ai/api/mcp/auth_callback";
    const client = await registerAssistant(next.headers, "Claude", callback);
    const verifier = randomBytes(40).toString("base64url");
    const params = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: callback,
      scope: "brain:read scan:write offline_access",
      resource: origin + "/mcp",
      state: "fixture-state",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    });
    const authorize = await auth.handler(
      new Request(origin + "/api/auth/oauth2/authorize?" + params, {
        headers: next.headers,
      }),
    );
    const location = authorize.headers.get("location");
    assert.ok(location, "Authorization must open the consent form");
    const signed = new URL(location, origin);
    assert.equal(signed.pathname, "/consent");
    const query = signed.searchParams.toString();
    assert.ok(await verifiedRequest(query));
    const form = new FormData();
    for (const [key, value] of Object.entries({
      query,
      decision: "approve",
      brain,
      record,
      scope: "brain:read",
      days: "14",
      offline: "yes",
    }))
      form.set(key, value);
    form.append("record", "unshared-record");
    await assert.rejects(decideConsent(next.headers, form));
    form.delete("record");
    form.set("record", record);
    form.set("revision:" + record, "100");
    await assert.rejects(decideConsent(next.headers, form), {
      code: "stale_consent",
    });
    form.set("revision:" + record, String(options[0].records[0].revision));
    const redirected = new URL(await decideConsent(next.headers, form));
    assert.equal(redirected.searchParams.get("state"), "fixture-state");
    const exchange = await auth.handler(
      new Request(origin + "/api/auth/oauth2/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: client.client_id,
          client_secret: client.client_secret!,
          code: redirected.searchParams.get("code")!,
          code_verifier: verifier,
          redirect_uri: callback,
          resource: origin + "/mcp",
        }),
      }),
    );
    const tokens = await exchange.json();
    assert.equal(
      exchange.status,
      200,
      typeof tokens.error === "string" ? tokens.error : "token exchange",
    );
    assert.ok(tokens.refresh_token);
    const apiRequest = new Request(origin + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + tokens.access_token },
    });
    const grant = await resourceAccess(apiRequest);
    assert.equal(grant.brain, brain);
    assert.deepEqual(grant.recordIds, [record]);
    assert.deepEqual(grant.scopes, ["brain:read"]);
    const graphGrants = async () =>
      (await transaction((db) => snapshot(db, brain, actor), true))
        .assistantGrants;
    assert.deepEqual(
      (await graphGrants())?.map(({ name, scopes, recordCount }) => ({
        name,
        scopes,
        recordCount,
      })),
      [{ name: "Claude", scopes: ["brain:read"], recordCount: 1 }],
    );
    await pool().query(
      "INSERT INTO website_members(brain,actor,role) VALUES($1,'guest-fixture','contributor')",
      [brain],
    );
    assert.equal(
      (await transaction((db) => snapshot(db, brain, "guest-fixture"), true))
        .assistantGrants,
      undefined,
    );
    await pool().query(
      "UPDATE knowledge SET revision=revision+1 WHERE brain=$1 AND id=$2",
      [brain, record],
    );
    assert.deepEqual(
      (await resourceAccess(apiRequest)).recordIds,
      [],
      "A newer private-source revision needs fresh consent",
    );
    await pool().query("UPDATE sources SET restricted=false WHERE brain=$1", [
      brain,
    ]);
    assert.deepEqual(
      (await resourceAccess(apiRequest)).recordIds,
      [record],
      "An approved public-source record remains readable",
    );
    await pool().query("UPDATE sources SET active=false WHERE brain=$1", [
      brain,
    ]);
    assert.deepEqual(
      (await resourceAccess(apiRequest)).recordIds,
      [],
      "Withdrawn evidence is withheld",
    );
    await pool().query("UPDATE sources SET active=true WHERE brain=$1", [
      brain,
    ]);
    await pool().query("INSERT INTO site_account_status VALUES ($1,true)", [
      next.session.user.id,
    ]);
    await assert.rejects(resourceAccess(apiRequest));
    assert.equal(await userSession(next.headers), null);
    await pool().query(
      "UPDATE site_account_status SET suspended=false WHERE user_id=$1",
      [next.session.user.id],
    );
    await pool().query("INSERT INTO site_workspace_status VALUES ($1,true)", [
      brain,
    ]);
    await assert.rejects(resourceAccess(apiRequest));
    await pool().query(
      "UPDATE site_workspace_status SET suspended=false WHERE brain=$1",
      [brain],
    );
    await resourceAccess(apiRequest);
    await pool().query(
      "UPDATE assistant_consents SET expires_at=now() WHERE id=$1",
      [grant.id],
    );
    await assert.rejects(resourceAccess(apiRequest));
    await pool().query(
      "UPDATE assistant_consents SET expires_at=now()+interval '1 hour' WHERE id=$1",
      [grant.id],
    );
    await revokeConsent(next.session.user.id, grant.id);
    await assert.rejects(resourceAccess(apiRequest));
    assert.deepEqual(await graphGrants(), []);
    const localKeys = createLocalJWKSet({ keys: [jwk] });
    const proof = await new SignJWT({
      nonce: "test-nonce",
      email: "fixture@example.invalid",
      email_verified: false,
    })
      .setProtectedHeader({ alg: "RS256", kid: "fixture" })
      .setIssuer("https://auth.openai.com")
      .setAudience("fixture-client")
      .setSubject("fixture-subject")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keys.privateKey);
    assert.equal(
      (
        await verifiedOpenAIIdentity(
          proof,
          localKeys,
          "fixture-client",
          "test-nonce",
        )
      ).email,
      null,
    );
    await assert.rejects(
      verifiedOpenAIIdentity(proof, localKeys, "fixture-client", "other-nonce"),
    );
    await assert.rejects(
      verifiedOpenAIIdentity(proof, localKeys, "other-client", "test-nonce"),
    );
    async function chatgpt(subject: string, verifiedEmail?: string) {
      const start = await auth.handler(
        new Request(origin + "/api/auth/siwc/start"),
      );
      const browser = start.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      const location = new URL(start.headers.get("location")!);
      assert.equal(location.origin, openai);
      assert.equal(location.searchParams.get("code_challenge_method"), "S256");
      openaiToken = await new SignJWT({
        nonce: location.searchParams.get("nonce"),
        ...(verifiedEmail
          ? { email: verifiedEmail, email_verified: true }
          : {}),
      })
        .setProtectedHeader({ alg: "RS256", kid: "fixture" })
        .setIssuer(openai)
        .setAudience("fixture-client")
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime("3m")
        .sign(keys.privateKey);
      const params = new URLSearchParams({
        state: location.searchParams.get("state")!,
        code: "fixture-code",
        iss: openai,
      });
      const req = () =>
        new Request(origin + "/api/auth/siwc/callback?" + params, {
          headers: { cookie: browser },
        });
      const response = await auth.handler(req());
      const replay = await auth.handler(req());
      assert.equal(replay.status, 400);
      return {
        url: response.headers.get("location"),
        cookies: response.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      };
    }
    const created = await chatgpt("new", "separate@example.invalid");
    assert.equal(new URL(created.url!, origin).pathname, "/workspace");
    const newUser = await userSession(new Headers({ cookie: created.cookies }));
    assert.equal(newUser?.user.email, "separate@example.invalid");
    const revisit = await chatgpt("new");
    assert.equal(
      (await userSession(new Headers({ cookie: revisit.cookies })))?.user.id,
      newUser.user.id,
    );
    const needsLink = await chatgpt("another", email);
    assert.equal(new URL(needsLink.url!, origin).pathname, "/sign-in/finish");
    assert.equal(
      await userSession(new Headers({ cookie: needsLink.cookies })),
      null,
    );
    const ticket = needsLink.cookies
      .split("; ")
      .find((c) => c.startsWith("upbi_openai_link="))!
      .split("=")[1];
    assert.equal(
      await linkOpenAIUser(ticket, first.session.user.id),
      "/workspace",
    );
    assert.equal(await linkOpenAIUser(ticket, first.session.user.id), null);
    const linked = await chatgpt("another");
    assert.equal(
      (await userSession(new Headers({ cookie: linked.cookies })))?.user.id,
      first.session.user.id,
    );
    await verifySocialLogins(origin);
    console.log(
      "Passed: two sign-ins, consent, record allowlist, OAuth PKCE/token, resource scope, suspension, expiry, revocation and full ChatGPT identity callback and explicit linking. Mail delivery and upstream identity responses are fixtures.",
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
main().catch((e) => {
  console.error(e instanceof Error ? e.stack : "Identity acceptance failed");
  process.exitCode = 1;
});
