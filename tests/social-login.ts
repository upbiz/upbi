import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { GET, POST } from "../app/api/auth/[...all]/route";
import { userSession } from "../server/auth";
import { signInMethods } from "../server/auth/settings";

const providers = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scopes: ["openid", "email", "profile"],
  },
  microsoft: {
    authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: ["openid", "email", "profile"],
  },
  github: {
    authorize: "https://github.com/login/oauth/authorize",
    token: "https://github.com/login/oauth/access_token",
    scopes: ["read:user", "user:email"],
  },
} as const;
type Provider = keyof typeof providers;
const providerIds = Object.keys(providers) as Provider[];

/** Configure synthetic credentials before Better Auth instantiates its provider registry. */
export function configureSocialFixtures() {
  delete process.env.MICROSOFT_TENANT_ID;
  for (const id of providerIds) {
    const prefix = id.toUpperCase();
    delete process.env[prefix + "_CLIENT_SECRET"];
    process.env[prefix + "_CLIENT_ID"] = id + "-fixture-id";
    assert.equal(signInMethods()[id], false);
    delete process.env[prefix + "_CLIENT_ID"];
    process.env[prefix + "_CLIENT_SECRET"] = "local-fixture-only";
    assert.equal(signInMethods()[id], false);
    process.env[prefix + "_CLIENT_ID"] = id + "-fixture-id";
    assert.equal(signInMethods()[id], true);
  }
}

function cookies(res: Response) {
  return res.headers
    .getSetCookie()
    .map((v) => v.split(";")[0])
    .join("; ");
}

export async function verifySocialLogins(origin: string) {
  const keys = await generateKeyPair("RS256");
  const jwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: "social-fixture",
    alg: "RS256",
  };
  const oldFetch = globalThis.fetch;
  const tenant = "aff089d5-1e7b-4441-9837-c034ed308253";
  try {
    for (const id of providerIds) {
      const config = providers[id];
      const redirect = origin + "/api/auth/callback/" + id;
      const email = id + "@login.example.invalid";
      const clientId = id + "-fixture-id";
      const start = async () => {
        const response = await POST(
          new Request(origin + "/api/auth/sign-in/social", {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify({ provider: id, callbackURL: "/workspace" }),
          }),
        );
        assert.equal(response.status, 200, id + " initiation");
        const url = new URL((await response.json()).url);
        assert.equal(url.origin + url.pathname, config.authorize);
        assert.equal(url.searchParams.get("redirect_uri"), redirect);
        assert.equal(url.searchParams.get("client_id"), clientId);
        assert.equal(url.searchParams.get("response_type"), "code");
        assert.equal(url.searchParams.get("code_challenge_method"), "S256");
        assert.deepEqual(
          url.searchParams.get("scope")!.split(" ").sort(),
          [...config.scopes].sort(),
        );
        assert.ok(url.searchParams.get("state"));
        return { url, cookie: cookies(response) };
      };

      // This boundary has no network fallback. All upstream responses are local fixtures.
      const exchanges: string[] = [];
      let challenge = "";
      let microsoftWithoutEmail = false;
      globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        const url = request.url;
        exchanges.push(url);
        if (url === config.token) {
          const body = new URLSearchParams(await request.text());
          assert.equal(body.get("code"), "fixture-code");
          assert.equal(body.get("redirect_uri"), redirect);
          const verifier = body.get("code_verifier");
          assert.ok(verifier);
          assert.equal(
            createHash("sha256").update(verifier).digest("base64url"),
            challenge,
          );
          const tokens: Record<string, string> = {
            access_token: "fixture-access",
            token_type: "Bearer",
          };
          if (id !== "github") {
            const issuer =
              id === "google"
                ? "https://accounts.google.com"
                : "https://login.microsoftonline.com/" + tenant + "/v2.0";
            const claims =
              id === "microsoft"
                ? {
                    tid: tenant,
                    oid: microsoftWithoutEmail
                      ? "5af71503-ce0f-4ab3-a818-5eb1829c2cae"
                      : "882affad-a9a0-4798-8cb1-5013f65ea291",
                    preferred_username: email,
                  }
                : { email_verified: true };
            tokens.id_token = await new SignJWT({
              name: "Fixture user",
              ...(microsoftWithoutEmail ? {} : { email }),
              ...claims,
            })
              .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
              .setSubject(id + "-fixture-user")
              .setIssuedAt()
              .setExpirationTime("5m")
              .setAudience(clientId)
              .setIssuer(issuer)
              .sign(keys.privateKey);
          }
          return Response.json(tokens);
        }
        if (
          url === "https://www.googleapis.com/oauth2/v3/certs" ||
          url === "https://login.microsoftonline.com/common/discovery/v2.0/keys"
        )
          return Response.json({ keys: [jwk] });
        if (url === "https://api.github.com/user")
          return Response.json({
            id: 55773,
            login: "fixture-user",
            email: null,
          });
        if (url === "https://api.github.com/user/emails")
          return Response.json([{ email, primary: true, verified: true }]);
        throw new Error(
          "Unexpected upstream request during " + id + " sign-in",
        );
      };

      const flow = await start();
      challenge = flow.url.searchParams.get("code_challenge")!;
      assert.ok(challenge);
      const callback = async (
        state: string,
        cookie: string,
        outcome: Record<string, string>,
      ) =>
        GET(
          new Request(
            redirect + "?" + new URLSearchParams({ state, ...outcome }),
            { headers: { cookie } },
          ),
        );
      const result = await callback(
        flow.url.searchParams.get("state")!,
        flow.cookie,
        { code: "fixture-code" },
      );
      assert.equal(
        new URL(result.headers.get("location")!, origin).pathname,
        "/workspace",
        id + " callback",
      );
      const session = await userSession(
        new Headers({ cookie: cookies(result) }),
      );
      assert.equal(session?.user.email, email);
      // A Microsoft email claim alone does not prove that the mailbox is verified.
      assert.equal(session.user.emailVerified, id !== "microsoft");
      const expectedUpstream =
        id === "github"
          ? [
              "https://api.github.com/user",
              "https://api.github.com/user/emails",
            ]
          : [];
      const keyEndpoint =
        id === "google"
          ? "https://www.googleapis.com/oauth2/v3/certs"
          : "https://login.microsoftonline.com/common/discovery/v2.0/keys";
      assert.deepEqual(
        exchanges.filter((url) => url !== keyEndpoint),
        [config.token, ...expectedUpstream],
      );
      if (id === "microsoft") {
        microsoftWithoutEmail = true;
        const signInWithoutEmail = async () => {
          const noEmail = await start();
          challenge = noEmail.url.searchParams.get("code_challenge")!;
          const signedIn = await callback(
            noEmail.url.searchParams.get("state")!,
            noEmail.cookie,
            { code: "fixture-code" },
          );
          assert.equal(
            new URL(signedIn.headers.get("location")!, origin).pathname,
            "/workspace",
          );
          return userSession(new Headers({ cookie: cookies(signedIn) }));
        };
        const mailboxless = await signInWithoutEmail();
        assert.ok(mailboxless);
        assert.match(
          mailboxless.user.email,
          /^ms-[a-f0-9]{32}@identity\.invalid$/,
        );
        assert.equal(mailboxless.user.emailVerified, false);
        assert.notEqual(mailboxless.user.id, session.user.id);
        assert.equal(
          (await signInWithoutEmail())?.user.id,
          mailboxless.user.id,
        );
      }
      const canceled = await start();
      const denied = await callback(
        canceled.url.searchParams.get("state")!,
        canceled.cookie,
        { error: "access_denied" },
      );
      const error = new URL(denied.headers.get("location")!, origin);
      assert.equal(error.pathname, "/sign-in", id + " canceled sign-in");
      assert.equal(error.searchParams.get("error"), "access_denied");
      assert.equal(
        await userSession(new Headers({ cookie: cookies(denied) })),
        null,
      );
    }
  } finally {
    globalThis.fetch = oldFetch;
  }
  console.log(
    "Passed Google, Microsoft and GitHub sign-in through the public routes, including Microsoft accounts without email claims, PKCE, local sessions and canceled sign-in. Upstream provider responses were fixtures.",
  );
}
