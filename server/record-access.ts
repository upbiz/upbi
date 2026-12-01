import type { Grant } from "./common";

export type RecordRights = {
  id: string;
  revision: number;
  approved: boolean;
  visibility: string;
};
export type SourceRights = { active: boolean; restricted: boolean };
export type Release = { grant_id: string; record_id: string; revision: number };

export function canReadRevision(
  record: RecordRights,
  source: SourceRights | undefined,
  releases: Release[],
  grant?: Grant,
  key = record.id,
  preview = false,
) {
  if (!record.approved || !source?.active) return false;
  if (!grant) return true;
  if (
    record.visibility !== "grantable" ||
    !grant.scope.readRecordIds.includes(key)
  )
    return false;
  return (
    !source.restricted ||
    releases.some(
      (r) =>
        r.grant_id === grant.id &&
        r.record_id === key &&
        r.revision === record.revision,
    ) ||
    (preview &&
      grant.scope.releaseOnIssue.some(
        (r) => r.recordId === key && r.revision === record.revision,
      ))
  );
}

export function canCite(source: SourceRights & { id: string }, grant?: Grant) {
  return (
    source.active &&
    (!grant ||
      (!source.restricted && grant.scope.citationSourceIds.includes(source.id)))
  );
}
