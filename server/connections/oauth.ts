import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { siteOrigin } from "../auth/settings";
import { hash, HttpError, id, secret, unavailable } from "../common";
import { lockBrain, transaction, type Db } from "../db";
import { requireOwner } from "../site-access";
import {
  connectorConfig,
  exchange,
  hubspotSegmentScope,
  providerId,
  type Credentials,
  type Provider,
} from "./providers";
import { verifyQuickBooksAccount, verifyStripeKey } from "./finance";
import { identifyGmail } from "./workspace-providers";

export const sourcesPath = (brain: string) =>
  "/workspace/" + encodeURIComponent(brain) + "/sources";
const setup = () =>
  new HttpError(
    503,
    "source_setup",
    "Configure this provider before connecting.",
  );
const callback = (origin: string, provider: Provider) =>
  origin + "/api/source-connections/" + provider + "/callback";

function encryptionKey() {
  const key = process.env.BETTER_AUTH_SECRET;
  if (!key || key.length < 32) throw setup();
  return createHash("sha256")
    .update("upbi.source-connection.v1\0")
    .update(key)
    .digest();
}

function seal(brain: string, provider: Provider, tokens: Credentials) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(`${brain}:${provider}`));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(tokens), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

function unseal(
  brain: string,
  provider: Provider,
  credential: string,
): Credentials {
  try {
    const data = Buffer.from(credential, "base64url");
    const cipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(),
      data.subarray(0, 12),
    );
    cipher.setAAD(Buffer.from(`${brain}:${provider}`));
    cipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        cipher.update(data.subarray(28)),
        cipher.final(),
      ]).toString("utf8"),
    );
  } catch {
    throw new HttpError(
      409,
      "source_reconnect",
      "Reconnect this source to restore access.",
    );
  }
}

export async function sourceSettings(db: Db, brain: string, actor: string) {
  await requireOwner(db, brain, actor);
  const { rows } = await db.query<{
    provider: Provider;
    linked_at: Date;
    imported_at: Date | null;
  }>(
    "SELECT provider,linked_at,imported_at FROM source_connections WHERE brain=$1",
    [brain],
  );
  return providerId.options.map((provider) => {
    const row = rows.find((connection) => connection.provider === provider);
    return {
      provider,
      ready: Boolean(
        siteOrigin() &&
        (provider === "stripe"
          ? (process.env.BETTER_AUTH_SECRET?.length ?? 0) >= 32
          : connectorConfig(provider)),
      ),
      linked: Boolean(row),
      importedAt: row?.imported_at?.toISOString() ?? null,
    };
  });
}

export async function beginConnection(
  db: Db,
  brain: string,
  actor: string,
  provider: Provider,
  segments = false,
) {
  await lockBrain(db, brain);
  await requireOwner(db, brain, actor);
  const config = connectorConfig(provider),
    origin = siteOrigin();
  if (!config || !origin) throw setup();
  const google = provider === "drive" || provider === "gmail";
  const state = secret(),
    verifier =
      google ||
      provider === "outlook" ||
      provider === "salesforce" ||
      provider === "teams"
        ? secret()
        : "";
  await db.query(
    `INSERT INTO source_oauth_states(token_hash,brain,provider,actor,verifier,expires_at)
      VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')
      ON CONFLICT(brain,provider) DO UPDATE SET token_hash=excluded.token_hash,actor=excluded.actor,
      verifier=excluded.verifier,expires_at=excluded.expires_at`,
    [hash(state), brain, provider, actor, verifier],
  );
  const url = new URL(config.authority);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: callback(origin, provider),
    ...(config.scope ? { scope: config.scope } : {}),
    state,
    response_type: "code",
  }).toString();
  if (google) {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
  }
  if (provider === "notion") url.searchParams.set("owner", "user");
  if (verifier) {
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set(
      "code_challenge",
      createHash("sha256").update(verifier).digest("base64url"),
    );
  }
  if (provider === "hubspot" && segments)
    url.searchParams.set("optional_scope", hubspotSegmentScope);
  return url.toString();
}

export async function finishConnection(
  provider: Provider,
  actor: string,
  state: string,
  code: string | null,
  realmId?: string | null,
) {
  const origin = siteOrigin();
  if (!origin || !/^[\w-]{43}$/.test(state) || (code?.length ?? 0) > 4000)
    throw unavailable();
  return transaction(async (db) => {
    const lookup = [hash(state), provider, actor];
    const where =
      "token_hash=$1 AND provider=$2 AND actor=$3 AND expires_at>now()";
    const initial = (
      await db.query<{ brain: string }>(
        `SELECT brain FROM source_oauth_states WHERE ${where}`,
        lookup,
      )
    ).rows[0];
    if (!initial) throw unavailable();
    await lockBrain(db, initial.brain);
    await requireOwner(db, initial.brain, actor);
    const row = (
      await db.query<{ brain: string; verifier: string }>(
        `DELETE FROM source_oauth_states WHERE ${where} RETURNING brain,verifier`,
        lookup,
      )
    ).rows[0];
    if (!row) throw unavailable();
    if (!code) return { brain: row.brain, connected: false };
    let tokens: Credentials;
    try {
      tokens = await exchange(provider, {
        grant_type: "authorization_code",
        code,
        redirect_uri: callback(origin, provider),
        ...(row.verifier ? { code_verifier: row.verifier } : {}),
      });
      if (provider === "quickbooks")
        tokens = await verifyQuickBooksAccount(tokens, realmId ?? "");
      if (provider === "gmail")
        tokens = { ...tokens, account: await identifyGmail(tokens.access) };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return { brain: row.brain, connected: false };
    }
    await saveConnection(db, row.brain, provider, tokens);
    return { brain: row.brain, connected: true };
  });
}

async function saveConnection(
  db: Db,
  brain: string,
  provider: Provider,
  tokens: Credentials,
) {
  await db.query(
    "UPDATE source_import_schedules SET next_run_at=NULL,lease=NULL,lease_until=NULL WHERE brain=$1 AND provider=$2",
    [brain, provider],
  );
  await db.query(
    `INSERT INTO source_connections(brain,provider,generation,credential) VALUES($1,$2,$3,$4)
    ON CONFLICT(brain,provider) DO UPDATE SET generation=excluded.generation,credential=excluded.credential,
    linked_at=now(),imported_at=NULL`,
    [brain, provider, id(), seal(brain, provider, tokens)],
  );
}

export async function connectStripe(
  db: Db,
  brain: string,
  actor: string,
  key: string,
) {
  await lockBrain(db, brain);
  await requireOwner(db, brain, actor);
  if (!siteOrigin()) throw setup();
  encryptionKey();
  await saveConnection(db, brain, "stripe", await verifyStripeKey(key));
}

export async function connectionToken(
  db: Db,
  brain: string,
  actor: string,
  provider: Provider,
) {
  await lockBrain(db, brain);
  await requireOwner(db, brain, actor);
  const row = (
    await db.query<{ credential: string; generation: string }>(
      "SELECT credential,generation FROM source_connections WHERE brain=$1 AND provider=$2",
      [brain, provider],
    )
  ).rows[0];
  if (!row)
    throw new HttpError(
      409,
      "source_disconnected",
      "Connect this source before importing.",
    );
  if (provider !== "stripe" && !connectorConfig(provider)) throw setup();
  let tokens = unseal(brain, provider, row.credential);
  if (tokens.expires <= Date.now() + 60_000) {
    tokens = await exchange(
      provider,
      { grant_type: "refresh_token", refresh_token: tokens.refresh },
      tokens,
    );
    await db.query(
      "UPDATE source_connections SET credential=$3 WHERE brain=$1 AND provider=$2",
      [brain, provider, seal(brain, provider, tokens)],
    );
  }
  return { tokens, generation: row.generation };
}

export async function disconnectSource(
  db: Db,
  brain: string,
  actor: string,
  provider: Provider,
) {
  await lockBrain(db, brain);
  await requireOwner(db, brain, actor);
  await db.query(
    "DELETE FROM source_oauth_states WHERE brain=$1 AND provider=$2",
    [brain, provider],
  );
  await db.query(
    "DELETE FROM source_connections WHERE brain=$1 AND provider=$2",
    [brain, provider],
  );
}
