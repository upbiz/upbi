import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  startAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";

/** A native public client. Its browser callback, verifier and tokens live only in this process. */
export async function authorizeCLI(
  endpoint: URL,
  clientId: string,
  scope: string,
  visit: (authorizationURL: URL) => void | Promise<void> = (url) => {
    process.stderr.write(
      "Open this URL to authorize the terminal client.\n" + url.href + "\n",
    );
  },
) {
  const discovered = await discoverOAuthServerInfo(endpoint);
  const metadata = discovered.authorizationServerMetadata;
  const issuer = discovered.authorizationServerUrl;
  if (
    !metadata ||
    metadata.issuer !== issuer ||
    discovered.resourceMetadata?.resource !== endpoint.href ||
    new URL(issuer).origin !== endpoint.origin ||
    new URL(metadata.authorization_endpoint).origin !== endpoint.origin ||
    !metadata.token_endpoint ||
    new URL(metadata.token_endpoint).origin !== endpoint.origin ||
    !metadata.code_challenge_methods_supported?.includes("S256")
  )
    throw new Error(
      "The endpoint did not publish matching UPBI resource and authorization metadata.",
    );
  const state = randomBytes(32).toString("base64url");
  const client = {
    client_id: clientId,
    issuer,
    token_endpoint_auth_method: "none" as const,
  };
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  let timer: NodeJS.Timeout | undefined;
  try {
    const port = (listener.address() as { port: number }).port;
    const redirectUri = "http://127.0.0.1:" + port + "/oauth/callback";
    const code = new Promise<string>((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("Authorization timed out.")),
        5 * 60_000,
      );
      listener.on("request", (request, response) => {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        if (
          request.method !== "GET" ||
          request.headers.host !== "127.0.0.1:" + port
        ) {
          response.writeHead(400).end("Invalid local request.");
          return;
        }
        const url = new URL(request.url || "/", redirectUri);
        if (url.pathname !== "/oauth/callback") {
          response.writeHead(404).end();
          return;
        }
        if (
          url.searchParams.get("state") !== state ||
          url.searchParams.get("iss") !== issuer
        ) {
          response
            .writeHead(400)
            .end("The sign-in request did not match this terminal.");
          return;
        }
        const authorizationCode = url.searchParams.get("code");
        if (!authorizationCode || url.searchParams.has("error")) {
          response
            .writeHead(400)
            .end("Access was not granted. Return to your terminal.");
          reject(new Error("The owner declined or cancelled authorization."));
          return;
        }
        response.end("Consent received. Return to your terminal.");
        resolve(authorizationCode);
      });
    });
    const { authorizationUrl, codeVerifier } = await startAuthorization(
      issuer,
      {
        metadata,
        clientInformation: client,
        redirectUrl: redirectUri,
        state,
        resource: endpoint,
        scope,
      },
    );
    const [authorizationCode] = await Promise.all([
      code,
      visit(authorizationUrl),
    ]);
    let tokens = await exchangeAuthorization(issuer, {
      metadata,
      clientInformation: client,
      authorizationCode,
      codeVerifier,
      redirectUri,
      resource: endpoint,
    });
    let expiry = Date.now() + (tokens.expires_in ?? 600) * 1000;
    return async () => {
      if (Date.now() >= expiry - 10_000 && tokens.refresh_token) {
        tokens = await refreshAuthorization(issuer, {
          metadata,
          clientInformation: client,
          refreshToken: tokens.refresh_token,
          resource: endpoint,
        });
        expiry = Date.now() + (tokens.expires_in ?? 600) * 1000;
      }
      return tokens.access_token;
    };
  } finally {
    clearTimeout(timer);
    listener.closeAllConnections();
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
}
