import { betterAuth } from "better-auth";
import { jwt, magicLink } from "better-auth/plugins";
import { oauthProvider } from "@better-auth/oauth-provider";
import { z } from "zod";
import { hash } from "../common";
import { pool } from "../db";
import {
  authConfigured,
  capabilities,
  consentContext,
  registeringClient,
  signInMethods,
  siteOrigin,
} from "./settings";
import { openaiIdentity } from "./openai";
import { sendLoginEmail } from "./mail";

function createIdentity() {
  const origin = siteOrigin();
  if (!origin || !authConfigured())
    throw new Error("UPBI identity is unconfigured.");
  const configured = signInMethods();
  const env = process.env;
  const resource = origin + "/mcp";
  const scopes = ["offline_access", ...Object.keys(capabilities)];
  return betterAuth({
    appName: "UPBI",
    baseURL: origin,
    onAPIError: { errorURL: origin + "/sign-in" },
    secret: env.BETTER_AUTH_SECRET!,
    database: pool(),
    trustedOrigins: [origin],
    disabledPaths: ["/token"],
    account: {
      accountLinking: { enabled: true, disableImplicitLinking: true },
      storeStateStrategy: "database",
      encryptOAuthTokens: true,
    },
    session: { cookieCache: { enabled: false }, freshAge: 600 },
    socialProviders: {
      ...(configured.google && {
        google: {
          clientId: env.GOOGLE_CLIENT_ID!,
          clientSecret: env.GOOGLE_CLIENT_SECRET!,
        },
      }),
      ...(configured.microsoft && {
        microsoft: {
          clientId: env.MICROSOFT_CLIENT_ID!,
          clientSecret: env.MICROSOFT_CLIENT_SECRET!,
          tenantId: env.MICROSOFT_TENANT_ID || "common",
          disableDefaultScope: true,
          scope: ["openid", "profile", "email"],
          disableProfilePhoto: true,
          mapProfileToUser(profile) {
            if (
              profile.email ||
              !z.uuid().safeParse(profile.tid).success ||
              !z.uuid().safeParse(profile.oid).success
            )
              return {};
            // Managed Entra users may have no mailbox. Keep their identity
            // separate from any real address or mutable sign-in name.
            const account = hash(`${profile.tid}:${profile.oid}`).slice(0, 32);
            return {
              email: `ms-${account}@identity.invalid`,
              emailVerified: false,
            };
          },
        },
      }),
      ...(configured.slack && {
        slack: {
          clientId: env.SLACK_CLIENT_ID!,
          clientSecret: env.SLACK_CLIENT_SECRET!,
        },
      }),
      ...(configured.github && {
        github: {
          clientId: env.GITHUB_CLIENT_ID!,
          clientSecret: env.GITHUB_CLIENT_SECRET!,
        },
      }),
    },
    databaseHooks: {
      session: {
        create: {
          before: async ({ userId }) => {
            const { rowCount } = await pool().query(
              "SELECT 1 FROM site_account_status WHERE user_id=$1 AND suspended",
              [userId],
            );
            return rowCount ? false : undefined;
          },
        },
      },
    },
    plugins: [
      jwt({
        disableSettingJwtHeader: true,
        jwt: { issuer: origin + "/api/auth" },
      }),
      ...(configured.email
        ? [
            magicLink({
              sendMagicLink: async ({ email, url }) =>
                sendLoginEmail(email, url),
              expiresIn: 600,
              storeToken: "hashed",
            }),
          ]
        : []),
      openaiIdentity(),
      oauthProvider({
        loginPage: "/sign-in",
        consentPage: "/consent",
        scopes,
        resources: [resource],
        grantTypes: ["authorization_code", "refresh_token"],
        accessTokenExpiresIn: 600,
        allowDynamicClientRegistration: false,
        allowUnauthenticatedClientRegistration: false,
        advertisedMetadata: {
          token_endpoint_auth_methods_supported: [
            "none",
            "client_secret_post",
            "client_secret_basic",
          ],
        },
        clientPrivileges: ({ action }) =>
          action === "create" && registeringClient.getStore() === true,
        resourcePrivileges: ({ action, resourceId }) =>
          action === "link" &&
          resourceId === resource &&
          registeringClient.getStore() === true,
        postLogin: {
          page: "/consent",
          shouldRedirect: () => false,
          consentReferenceId: ({ user }) => {
            const current = consentContext.getStore();
            return current?.userId === user.id ? current.id : undefined;
          },
        },
        customAccessTokenClaims: ({ referenceId }) =>
          referenceId ? { upbi_grant: referenceId } : {},
      }),
    ],
  });
}
let instance: ReturnType<typeof createIdentity> | undefined;
export const identity = () => (instance ??= createIdentity());
