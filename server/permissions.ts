import type { Db } from "./db";
import fixtures from "../docs/contract/fixture-profiles.json";
import {
  bad,
  forbidden,
  hash,
  HttpError,
  id,
  invalid,
  profileId,
  secret,
  unavailable,
  type Brain,
  type Grant,
  type Scope,
} from "./common";

export async function authenticate(db: Db, token: string) {
  if (!token) throw invalid();
  const row = (
    await db.query<Grant>(
      "SELECT * FROM grants WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > clock_timestamp()",
      [hash(token)],
    )
  ).rows[0];
  if (!row) throw invalid();
  return row;
}
export async function owner(db: Db, token: string) {
  if (!token) throw invalid();
  const brain = (
    await db.query<Brain>(
      "SELECT id,issuer,name FROM brains WHERE owner_hash=$1",
      [hash(token)],
    )
  ).rows[0];
  if (!brain) throw invalid();
  return brain;
}
export async function business(db: Db, brain: string) {
  const row = (
    await db.query<Brain>("SELECT id,issuer,name FROM brains WHERE id=$1", [
      brain,
    ])
  ).rows[0];
  if (!row) throw unavailable();
  return row;
}
export function action(g: Grant, name: string) {
  if (!g.scope.actions.includes(name)) throw forbidden();
}
export function profileAccess(g: Grant, requested: string | null) {
  if (requested !== profileId || g.scope.profile !== requested)
    throw new HttpError(406, "unsupported_profile", "Profile unavailable.");
}
export function canPropose(g: Grant, recordId: string, fieldId: string) {
  return (
    g.scope.actions.includes("change:propose") &&
    g.scope.proposalTargets.some(
      (t) => t.recordId === recordId && t.fieldId === fieldId,
    )
  );
}
export async function activeGrants(db: Db, brain: string): Promise<Grant[]> {
  return (
    await db.query(
      "SELECT * FROM grants WHERE brain=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() ORDER BY id",
      [brain],
    )
  ).rows;
}
export function publicGrant(brain: Brain, g: Grant) {
  return {
    id: g.id,
    issuer: brain.issuer,
    businessId: brain.id,
    appName: g.app_name,
    ...g.scope,
  };
}
export async function validateGrant(db: Db, brain: Brain, scope: Scope) {
  const fixture = fixtures.profiles.find((f) => f.id === scope?.profile);
  const supportedActions = fixture?.actions ?? [
    "context:read",
    "change:propose",
  ];
  if (
    !scope ||
    !scope.appId ||
    !scope.principalId ||
    (!fixture && scope.profile !== profileId) ||
    !Number.isFinite(Date.parse(scope.expiresAt)) ||
    Date.parse(scope.expiresAt) <= Date.now() ||
    !Array.isArray(scope.actions) ||
    !scope.actions.includes(fixture ? "record:read" : "context:read") ||
    scope.actions.some((a) => !supportedActions.includes(a)) ||
    !Array.isArray(scope.readRecordIds) ||
    (!fixture && !scope.readRecordIds.includes(brain.id)) ||
    !Array.isArray(scope.releaseOnIssue) ||
    !Array.isArray(scope.proposalTargets) ||
    !Array.isArray(scope.citationSourceIds)
  )
    throw bad();
  const rows = (
    await db.query(
      "SELECT id,type,revision,approved,visibility FROM knowledge WHERE brain=$1",
      [brain.id],
    )
  ).rows;
  const facts = (
    await db.query(
      "SELECT p.id,k.revision FROM policy_facts p JOIN knowledge k ON k.brain=p.brain AND k.id=p.rule_id WHERE p.brain=$1",
      [brain.id],
    )
  ).rows;
  const fixtureTypes = fixtures.profiles.flatMap((f) => f.types);
  const allowedRows = fixture
    ? rows.filter(
        (r) =>
          fixture.types.includes(r.type) ||
          (fixture.types.includes("AudienceSizeRange") &&
            r.type === "LegacyAudienceSize"),
      )
    : [...rows.filter((r) => !fixtureTypes.includes(r.type)), ...facts];
  const allowed = new Map(allowedRows.map((r) => [r.id, r]));
  const keys = [
    "appId",
    "principalId",
    "profile",
    "expiresAt",
    "actions",
    "readRecordIds",
    "citationSourceIds",
    "releaseOnIssue",
    "proposalTargets",
  ];
  if (
    Object.keys(scope).some((k) => !keys.includes(k)) ||
    typeof scope.appId !== "string" ||
    typeof scope.principalId !== "string" ||
    new Set(scope.readRecordIds).size !== scope.readRecordIds.length ||
    new Set(scope.actions).size !== scope.actions.length ||
    scope.proposalTargets.some((t) => !t || typeof t.recordId !== "string") ||
    scope.releaseOnIssue.some((t) => !t || !Number.isInteger(t.revision))
  )
    throw bad();
  for (const k of scope.readRecordIds) if (!allowed.has(k)) throw unavailable();
  for (const target of scope.proposalTargets)
    if (
      !scope.readRecordIds.includes(target.recordId) ||
      target.fieldId !== "order:minimumGuests" ||
      !scope.actions.includes("change:propose")
    )
      throw bad();
  for (const release of scope.releaseOnIssue) {
    const record = allowed.get(release.recordId);
    if (
      !scope.readRecordIds.includes(release.recordId) ||
      record?.approved === false ||
      record?.visibility === "private"
    )
      throw forbidden();
    const validHistoricalRevision =
      record?.type === "FinancialMetric" &&
      scope.actions.includes("history:read") &&
      (
        await db.query(
          "SELECT 1 FROM record_history WHERE brain=$1 AND record_id=$2 AND revision=$3",
          [brain.id, release.recordId, release.revision],
        )
      ).rowCount === 1;
    if (record?.revision !== release.revision && !validHistoricalRevision)
      throw new HttpError(
        409,
        "stale_revision",
        "Review the current revision.",
      );
  }
  const sources = (
    await db.query(
      "SELECT id FROM sources WHERE brain=$1 AND active AND NOT restricted",
      [brain.id],
    )
  ).rows.map((s) => s.id);
  if (scope.citationSourceIds.some((s) => !sources.includes(s)))
    throw forbidden();
}
export function prospective(
  brain: Brain,
  scope: Scope,
  appName: string,
): Grant {
  return {
    id: id(),
    brain: brain.id,
    app_name: appName,
    app_id: scope.appId,
    scope,
    expires_at: new Date(scope.expiresAt),
    revoked_at: null,
  };
}
export async function issue(
  db: Db,
  brain: Brain,
  scope: Scope,
  appName: string,
) {
  await validateGrant(db, brain, scope);
  const grant = prospective(brain, scope, appName),
    credential = secret();
  await db.query(
    "INSERT INTO grants(brain,id,app_id,app_name,principal_id,token_hash,expires_at,scope) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
    [
      brain.id,
      grant.id,
      scope.appId,
      appName,
      scope.principalId,
      hash(credential),
      scope.expiresAt,
      scope,
    ],
  );
  for (const r of scope.releaseOnIssue)
    await db.query("INSERT INTO releases VALUES($1,$2,$3,$4)", [
      brain.id,
      r.recordId,
      r.revision,
      grant.id,
    ]);
  return { grant, credential };
}
export async function revoke(db: Db, brain: string, grantId: string) {
  const changed = await db.query(
    "UPDATE grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE brain=$1 AND id=$2",
    [brain, grantId],
  );
  if (!changed.rowCount) throw unavailable();
}
