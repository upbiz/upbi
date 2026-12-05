import {
  bad,
  digest,
  forbidden,
  hash,
  HttpError,
  id,
  invalid,
  unavailable,
} from "../common";
import { actorForUser } from "../auth/settings";
import type { Db } from "../db";
import definition from "../../docs/contract/market-context/profile.json";
import schema from "../../docs/contract/market-context/response.schema.json";
import catalog from "../../docs/contract/company-catalog.json";

export async function marketRead(
  db: Db,
  operation: string,
  q: URLSearchParams,
  token: string,
) {
  if (!["discover", "context", "changes"].includes(operation))
    throw unavailable();
  if (!token) throw invalid();
  const g = (
    await db.query(
      `SELECT g.*, b.issuer,b.owner_hash,
    EXISTS(SELECT 1 FROM website_brains WHERE brain=g.brain) AS managed_workspace,
    EXISTS(SELECT 1 FROM site_workspace_status WHERE brain=g.brain AND suspended) AS suspended,
    g.expires_at>clock_timestamp() AS current FROM market_grants g JOIN brains b ON b.id=g.brain
    WHERE g.token_hash=$1 FOR SHARE OF g`,
      [hash(token)],
    )
  ).rows[0];
  if (!g) throw invalid();
  const grant = {
    id: g.id,
    app: g.app,
    purpose: definition.purpose,
    audience: definition.audience,
    expiresAt: g.expires_at.toISOString(),
  };
  if (
    (q.has("purpose") && q.get("purpose") !== grant.purpose) ||
    (q.has("audience") && q.get("audience") !== grant.audience) ||
    (q.has("businessId") && q.get("businessId") !== g.brain) ||
    (q.has("app") && q.get("app") !== g.app)
  )
    throw forbidden();
  if (
    (operation !== "discover" && q.get("profile") !== definition.id) ||
    (operation === "discover" &&
      q.has("profile") &&
      q.get("profile") !== definition.id)
  )
    throw new HttpError(406, "unsupported_profile", "Profile unavailable.");
  const base = {
    profile: definition.id,
    issuer: g.issuer,
    businessId: g.brain,
    grant,
  };
  let active = g.current && !g.revoked && !g.suspended;
  if (active && g.owner_actor.startsWith("owner:"))
    active = !g.managed_workspace && g.owner_actor.slice(6) === g.owner_hash;
  else if (active) {
    const person = g.owner_actor.slice(5);
    active =
      g.owner_actor.startsWith("user:") &&
      Boolean(
        (
          await db.query(
            `SELECT 1 FROM website_members m JOIN "user" u ON u.id=$3 AND u."emailVerified"
      WHERE m.brain=$1 AND m.actor=$2 AND m.role='owner' AND NOT EXISTS(SELECT 1 FROM site_account_status WHERE user_id=u.id AND suspended)`,
            [g.brain, actorForUser(person), person],
          )
        ).rowCount,
      );
  }
  const cursor = q.get("cursor");
  if (cursor && operation !== "changes") throw bad();
  if (cursor && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(cursor))
    throw unavailable();
  if (!active && !(cursor && operation === "changes")) throw invalid();
  if (operation === "discover") {
    const path = definition.basePath;
    return {
      issuer: g.issuer,
      businessId: g.brain,
      profiles: [
        {
          id: definition.id,
          sha256: digest(definition),
          schemaSha256: digest(schema),
          catalogSha256: digest(catalog),
          readHref: path + "/context?profile=" + definition.id,
          changesHref: path + "/changes?profile=" + definition.id,
        },
      ],
    };
  }
  const previous = cursor
    ? (
        await db.query(
          "SELECT versions FROM market_cursors WHERE grant_id=$1 AND id=$2 AND expires_at>clock_timestamp()",
          [g.id, cursor],
        )
      ).rows[0]
    : null;
  if (cursor && !previous) throw unavailable();
  // Per-grant indexed join. A private statement is visible only through an exact revision release.
  const rows = active
    ? (
        await db.query(
          `SELECT a.id,a.revision,a.term,a.value,a.scope,a.offering_id AS "offeringId",a.strength,
    a.certainty,a.method,a.review,a.observed_at AS "observedAt",s.effective_at AS "effectiveAt",s.origin,r.display,r.wording,r.cite,
    CASE WHEN r.wording THEN e.excerpt END AS original,CASE WHEN r.cite THEN e.label END AS citation
    FROM market_releases r JOIN market_assertions a ON a.brain=r.brain AND a.id=r.assertion_id AND a.revision=r.revision
    JOIN market_statements s ON a.brain=s.brain AND s.id=a.statement_id JOIN sources e ON e.brain=s.brain AND e.id=s.source_id
    WHERE r.brain=$1 AND r.grant_id=$2 AND NOT a.retired AND NOT s.withdrawn AND e.active AND a.review<>'disputed' ORDER BY a.id`,
          [g.brain, g.id],
        )
      ).rows
    : [];
  const offerings = new Map(
    rows
      .filter(
        (r) => r.term === "offering.service" || r.term === "offering.product",
      )
      .map((r) => [r.id, r]),
  );
  const assertions = rows
    .filter((r) => !r.offeringId || offerings.has(r.offeringId))
    .map((r) => {
      const { display, wording, cite, original, citation, ...fact } = r;
      const canDisplay =
        display && (!r.offeringId || offerings.get(r.offeringId)?.display);
      return {
        ...fact,
        observedAt: r.observedAt.toISOString(),
        effectiveAt: r.effectiveAt?.toISOString() ?? null,
        rights: [
          "evaluate",
          ...(canDisplay ? ["display"] : []),
          ...(wording ? ["wording"] : []),
          ...(cite ? ["cite"] : []),
        ],
        ...(wording ? { wording: original } : {}),
        ...(cite ? { citation } : {}),
      };
    });
  const versions = Object.fromEntries(assertions.map((a) => [a.id, digest(a)]));
  const before = previous?.versions ?? {};
  // Cursors store identifiers and digests only; repeated revalidation reuses an unexpired cursor.
  const fingerprint = digest(versions);
  let next = (
    await db.query(
      "SELECT id FROM market_cursors WHERE grant_id=$1 AND fingerprint=$2 AND expires_at>clock_timestamp()",
      [g.id, fingerprint],
    )
  ).rows[0]?.id;
  if (!next) {
    await db.query(
      "DELETE FROM market_cursors WHERE expires_at<=clock_timestamp()",
    );
    next = (
      await db.query(
        `INSERT INTO market_cursors(id,grant_id,fingerprint,versions,expires_at)
      VALUES($1,$2,$3,$4,clock_timestamp()+interval '7 days') ON CONFLICT(grant_id,fingerprint) DO UPDATE SET fingerprint=excluded.fingerprint RETURNING id`,
        [id(), g.id, fingerprint, versions],
      )
    ).rows[0].id;
  }
  if (operation === "context") return { ...base, cursor: next, assertions };
  return {
    ...base,
    cursor: next,
    updated: assertions.filter((a) => before[a.id] !== versions[a.id]),
    removed: Object.keys(before)
      .filter((k) => !Object.hasOwn(versions, k))
      .sort(),
  };
}
