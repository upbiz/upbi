import { z } from "zod";
import { hash, id, secret, HttpError, unavailable, bad } from "../common";
import type { Db } from "../db";
import { interpret, method, type Candidate } from "./interpret";

const uuid = z.string().uuid();
const rev = z.number().int().positive();
const statement = z
  .object({
    operation: z.literal("interpret"),
    statementId: uuid.optional(),
    expectedRevision: rev.optional(),
    wording: z.string().min(1).max(12000),
    sourceLabel: z.string().min(1).max(250),
    sourceId: z.string().min(1).max(160).optional(),
    origin: z.enum(["owner", "community", "public-evidence", "machine"]),
    scope: z.enum(["company", "offering", "unknown"]),
    offeringId: uuid.optional(),
    effectiveAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
const rights = z
  .array(z.enum(["evaluate", "display", "wording", "cite"]))
  .min(1)
  .max(4);
const command = z.discriminatedUnion("operation", [
  statement,
  z
    .object({
      operation: z.literal("review"),
      assertionId: uuid,
      expectedRevision: rev,
      outcome: z.enum(["owner-confirmed", "disputed"]),
    })
    .strict(),
  z
    .object({
      operation: z.literal("withdraw"),
      assertionId: uuid,
      expectedRevision: rev,
    })
    .strict(),
  z
    .object({
      operation: z.literal("withdraw-source"),
      statementId: uuid,
      expectedRevision: rev,
    })
    .strict(),
  z
    .object({
      operation: z.literal("grant"),
      app: z.string().regex(/^[a-z0-9-]{1,80}$/),
      expiresAt: z.string().datetime({ offset: true }),
      records: z
        .array(z.object({ id: uuid, revision: rev, rights }).strict())
        .min(1)
        .max(200),
    })
    .strict(),
  z.object({ operation: z.literal("revoke"), grantId: uuid }).strict(),
]);
const conflict = () =>
  new HttpError(409, "stale_revision", "Refresh the current revision.");
const isOffering = (f: Candidate) =>
  ["offering.product", "offering.service"].includes(f.term);

async function saveStatement(
  db: Db,
  brain: string,
  body: z.infer<typeof statement>,
) {
  if (
    (body.scope === "offering") !== Boolean(body.offeringId) ||
    Boolean(body.statementId) !== Boolean(body.expectedRevision)
  )
    throw bad();
  if (body.offeringId) {
    const target = await db.query(
      "SELECT 1 FROM market_assertions WHERE brain=$1 AND id=$2 AND term IN ('offering.service','offering.product') AND NOT retired",
      [brain, body.offeringId],
    );
    if (!target.rowCount) throw unavailable();
  }
  const statementId = body.statementId ?? id();
  const old = await db.query(
    "SELECT revision,origin FROM market_statements WHERE brain=$1 AND id=$2 AND NOT withdrawn FOR UPDATE",
    [brain, statementId],
  );
  if (body.statementId && !old.rowCount) throw unavailable();
  if (
    old.rowCount &&
    (old.rows[0].revision !== body.expectedRevision ||
      old.rows[0].origin !== body.origin)
  )
    throw conflict();
  const nextRevision = (body.expectedRevision ?? 0) + 1;
  const source = body.sourceId ?? id();
  if (body.sourceId) {
    const evidence = await db.query(
      "SELECT 1 FROM sources WHERE brain=$1 AND id=$2 AND active AND label=$3 AND excerpt=$4",
      [brain, source, body.sourceLabel, body.wording],
    );
    if (!evidence.rowCount) throw unavailable();
  } else {
    await db.query(
      "INSERT INTO sources(brain,id,label,excerpt,restricted) VALUES($1,$2,$3,$4,true)",
      [brain, source, body.sourceLabel, body.wording],
    );
  }
  await db.query(
    `INSERT INTO market_statements(brain,id,revision,source_id,origin,scope,offering_id,effective_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(brain,id) DO UPDATE SET revision=excluded.revision,
    source_id=excluded.source_id,scope=excluded.scope,offering_id=excluded.offering_id,effective_at=excluded.effective_at`,
    [
      brain,
      statementId,
      nextRevision,
      source,
      body.origin,
      body.scope,
      body.offeringId ?? null,
      body.effectiveAt ?? null,
    ],
  );
  const previous = (
    await db.query(
      "SELECT * FROM market_assertions WHERE brain=$1 AND statement_id=$2 AND NOT retired FOR UPDATE",
      [brain, statementId],
    )
  ).rows;
  const candidates = interpret(body.wording);
  const previousOffers = previous.filter(isOffering);
  const offered = candidates.filter(isOffering);
  if (body.offeringId && offered.length) throw bad();
  await db.query(
    "UPDATE market_assertions SET retired=true WHERE brain=$1 AND statement_id=$2 AND NOT retired",
    [brain, statementId],
  );
  // A single offered item may be renamed. Splits create new identities, outside earlier releases.
  const primary =
    offered.length === 1 && !body.offeringId
      ? previousOffers.length === 1 &&
        previousOffers[0].term === offered[0].term
        ? previousOffers[0].id
        : id()
      : null;
  const assertions = [];
  const consumed = new Set<string>();
  for (const candidate of candidates) {
    const offeringId = isOffering(candidate)
      ? null
      : (body.offeringId ?? primary);
    const scope = isOffering(candidate)
      ? "company"
      : offeringId
        ? "offering"
        : offered.length > 1
          ? "unknown"
          : body.scope;
    const same = previous.find(
      (p) =>
        !consumed.has(p.id) &&
        p.term === candidate.term &&
        JSON.stringify(p.value) === JSON.stringify(candidate.value) &&
        p.scope === scope &&
        p.offering_id === offeringId,
    );
    const recordId =
      isOffering(candidate) && primary ? primary : (same?.id ?? id());
    consumed.add(recordId);
    const row = (
      await db.query(
        `INSERT INTO market_assertions(brain,id,statement_id,revision,term,value,strength,certainty,method,review,scope,offering_id)
      VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,'unreviewed',$9,$10)
      ON CONFLICT(brain,id) DO UPDATE SET revision=market_assertions.revision+1,term=excluded.term,value=excluded.value,strength=excluded.strength,
      certainty=excluded.certainty,method=excluded.method,review='unreviewed',scope=excluded.scope,offering_id=excluded.offering_id,observed_at=now(),retired=false
      RETURNING id,term,value,revision,scope,offering_id AS "offeringId",strength,review`,
        [
          brain,
          recordId,
          statementId,
          candidate.term,
          JSON.stringify(candidate.value),
          candidate.strength,
          body.origin === "machine" ? "inferred" : candidate.certainty,
          method,
          scope,
          offeringId,
        ],
      )
    ).rows[0];
    assertions.push(row);
  }
  await db.query(
    "INSERT INTO market_statement_versions(brain,statement_id,revision,source_id,origin,assertions) VALUES($1,$2,$3,$4,$5,$6)",
    [
      brain,
      statementId,
      nextRevision,
      source,
      body.origin,
      JSON.stringify(assertions),
    ],
  );
  return {
    statementId,
    revision: nextRevision,
    wording: body.wording,
    assertions,
  };
}

// All owner mutations run under the caller's tenant lock and authorization.
export async function manageMarket(
  db: Db,
  brain: string,
  ownerActor: string,
  input: unknown,
) {
  const parsed = command.safeParse(input);
  if (!parsed.success) throw bad();
  const body = parsed.data;
  if (body.operation === "interpret") return saveStatement(db, brain, body);
  if (body.operation === "grant") {
    if (
      Date.parse(body.expiresAt) <= Date.now() ||
      new Set(body.records.map((r) => r.id)).size !== body.records.length
    )
      throw bad();
    const grantId = id(),
      token = secret();
    await db.query(
      "INSERT INTO market_grants(id,brain,app,owner_actor,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
      [grantId, brain, body.app, ownerActor, hash(token), body.expiresAt],
    );
    for (const record of body.records) {
      if (
        !record.rights.includes("evaluate") ||
        new Set(record.rights).size !== record.rights.length
      )
        throw bad();
      const r = await db.query(
        `INSERT INTO market_releases(brain,grant_id,assertion_id,revision,display,wording,cite)
        SELECT a.brain,$1,a.id,a.revision,$5,$6,$7 FROM market_assertions a JOIN market_statements s ON s.brain=a.brain AND s.id=a.statement_id
        JOIN sources e ON e.brain=s.brain AND e.id=s.source_id WHERE a.brain=$2 AND a.id=$3 AND a.revision=$4 AND NOT a.retired AND a.review<>'disputed' AND NOT s.withdrawn AND e.active`,
        [
          grantId,
          brain,
          record.id,
          record.revision,
          record.rights.includes("display"),
          record.rights.includes("wording"),
          record.rights.includes("cite"),
        ],
      );
      if (!r.rowCount) throw conflict();
    }
    return { grantId, token };
  }
  if (body.operation === "revoke") {
    const result = await db.query(
      "UPDATE market_grants SET revoked=true WHERE brain=$1 AND id=$2",
      [brain, body.grantId],
    );
    if (!result.rowCount) throw unavailable();
    return { revoked: true };
  }
  if (body.operation === "withdraw-source") {
    const result = await db.query(
      "UPDATE market_statements SET withdrawn=true,revision=revision+1 WHERE brain=$1 AND id=$2 AND revision=$3 AND NOT withdrawn RETURNING source_id",
      [brain, body.statementId, body.expectedRevision],
    );
    if (!result.rowCount) throw conflict();
    // Withdrawing this contribution cannot deactivate other independent uses of shared evidence.
    return { withdrawn: true };
  }
  const result = await db.query(
    `UPDATE market_assertions SET retired=$4,review=coalesce($5,review),revision=revision+1
    WHERE brain=$1 AND id=$2 AND revision=$3 AND NOT retired RETURNING id,revision,review`,
    [
      brain,
      body.assertionId,
      body.expectedRevision,
      body.operation === "withdraw",
      body.operation === "review" ? body.outcome : null,
    ],
  );
  if (!result.rowCount) throw conflict();
  await db.query(
    "INSERT INTO market_reviews(brain,assertion_id,revision,actor,outcome) VALUES($1,$2,$3,$4,$5)",
    [
      brain,
      body.assertionId,
      result.rows[0].revision,
      ownerActor,
      body.operation === "review" ? body.outcome : "withdrawn",
    ],
  );
  return result.rows[0];
}
