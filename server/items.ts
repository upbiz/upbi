import { parseDocument } from "yaml";
import { z } from "zod";
import { type Db, lockBrain } from "./db";
import { bad, forbidden, HttpError, id, unavailable } from "./common";
import {
  findCatalogField,
  validateCatalogValue,
  catalogValueReferences,
} from "./catalog";
import { requireOwner } from "./site-access";

export type Access = {
  id: string;
  brain: string;
  actor: string;
  clientId: string;
  scopes: string[];
  recordIds: string[];
};
export type Principal = { brain: string; actor: string; grant?: Access };
export function needs(p: Principal, scope: string) {
  if (p.grant && !p.grant.scopes.includes(scope)) throw forbidden();
}
const ids = z.array(z.string().min(1).max(160)).max(256);
const input = z.object({
  kind: z.enum(["field", "memory", "skill"]),
  title: z.string().trim().min(1).max(160),
  value: z.unknown(),
  fieldId: z.string().max(120).optional(),
  subjectId: z.string().max(160).optional(),
  source: z.string().trim().min(1).max(300),
  itemId: z.string().uuid().optional(),
  baseRevision: z.number().int().nonnegative().default(0),
  recordRefs: ids.default([]),
  sourceRefs: ids.default([]),
  audience: ids.default([]),
  visibility: z.enum(["company", "private", "team"]).default("company"),
  collectionId: z.string().optional(),
});
export type Entry = z.infer<typeof input>;
export function skillMetadata(content: unknown) {
  if (typeof content !== "string" || Buffer.byteLength(content) > 100000)
    throw bad();
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]+)$/.exec(content);
  if (!match || !match[2].trim())
    throw new HttpError(
      400,
      "invalid_skill",
      "Supply a SKILL.md with a name, description and instructions.",
    );
  const doc = parseDocument(match[1], { schema: "core", strict: true });
  if (doc.errors.length) throw bad();
  const front = doc.toJS({ maxAliasCount: 0 });
  if (
    !front ||
    typeof front.name !== "string" ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(front.name) ||
    front.name.length > 64 ||
    typeof front.description !== "string" ||
    !front.description.trim() ||
    front.description.length > 1024
  )
    throw bad();
  return {
    name: front.name,
    description: front.description,
    refs: [...content.matchAll(/upbi:record\/([A-Za-z0-9_.:-]+)/g)].map(
      (r) => r[1],
    ),
  };
}
async function approvedRecords(db: Db, brain: string, refs: string[]) {
  if (!refs.length) return true;
  const rows = await db.query(
    "SELECT id FROM knowledge WHERE brain=$1 AND id=ANY($2) AND approved AND visibility='grantable' UNION SELECT id FROM work_items WHERE brain=$1 AND id=ANY($2) AND visibility='company' AND NOT retired",
    [brain, refs],
  );
  return rows.rows.length === new Set(refs).size;
}
export async function readItems(
  db: Db,
  p: Principal,
  kind?: string,
  itemId?: string,
) {
  if (!p.grant) await requireOwner(db, p.brain, p.actor);
  const rows = (
    await db.query(
      "SELECT * FROM work_items WHERE brain=$1 AND NOT retired AND ($2::text IS NULL OR kind=$2) AND ($3::text IS NULL OR id=$3) ORDER BY title,id",
      [p.brain, kind ?? null, itemId ?? null],
    )
  ).rows;
  const result = [];
  for (const row of rows) {
    const grant = p.grant;
    if (row.visibility === "private" && row.author !== p.actor) continue;
    if (grant) {
      const scope =
        row.kind === "skill"
          ? "skill:read"
          : row.kind === "memory"
            ? "memory:read"
            : "brain:read";
      if (!grant.scopes.includes(scope)) continue;
      if (row.visibility === "company" && !grant.recordIds.includes(row.id))
        continue;
      if (
        row.visibility === "private" &&
        row.client_id !== grant.clientId &&
        !row.audience.includes(grant.clientId)
      )
        continue;
      if (row.visibility === "team" && !row.audience.includes(grant.clientId))
        continue;
      if (
        row.record_refs.some((r: string) => !grant.recordIds.includes(r)) ||
        !(await approvedRecords(db, p.brain, row.record_refs))
      )
        continue;
      // Current MCP grants have no evidence-reading capability.
      if (row.source_refs.length) continue;
    }
    result.push({
      id: row.id,
      kind: row.kind,
      title: row.title,
      value: row.value,
      revision: row.revision,
      fieldId: row.field_id,
      subjectId: row.subject_id,
      visibility: row.visibility,
      recordRefs: row.record_refs,
      ...(!grant
        ? {
            source: row.source_label,
            sourceRefs: row.source_refs,
            audience: row.audience,
          }
        : {}),
    });
  }
  return result;
}
export async function saveItem(
  db: Db,
  p: Principal,
  raw: unknown,
  direct = false,
) {
  if (!p.grant) await requireOwner(db, p.brain, p.actor);
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw bad();
  const entry = parsed.data;
  needs(
    p,
    entry.kind === "memory"
      ? "memory:write"
      : entry.kind === "skill"
        ? "skill:propose"
        : "knowledge:propose",
  );
  if (entry.kind === "field") {
    const field = findCatalogField(entry.fieldId ?? "");
    if (!field || !entry.subjectId || !validateCatalogValue(field, entry.value))
      throw new HttpError(
        400,
        "invalid_field",
        "Choose a field, subject and value matching its published definition.",
      );
    const refs = catalogValueReferences(field, entry.value);
    entry.recordRefs.push(entry.subjectId, ...refs.recordIds);
    entry.sourceRefs.push(...refs.sourceIds);
  } else if (entry.kind === "skill") {
    entry.recordRefs.push(...skillMetadata(entry.value).refs);
  } else if (
    typeof entry.value !== "string" ||
    !entry.value.trim() ||
    entry.value.length > 16000
  )
    throw bad();
  entry.recordRefs = [...new Set(entry.recordRefs)];
  entry.sourceRefs = [...new Set(entry.sourceRefs)];
  if (entry.kind !== "memory" && entry.visibility !== "company") throw bad();
  if (
    p.grant &&
    (entry.recordRefs.some((ref) => !p.grant!.recordIds.includes(ref)) ||
      entry.sourceRefs.length)
  )
    throw unavailable();
  if (!(await approvedRecords(db, p.brain, entry.recordRefs)))
    throw unavailable();
  if (
    entry.sourceRefs.length &&
    (
      await db.query(
        "SELECT id FROM sources WHERE brain=$1 AND id=ANY($2) AND active",
        [p.brain, entry.sourceRefs],
      )
    ).rowCount !== entry.sourceRefs.length
  )
    throw unavailable();
  await lockBrain(db, p.brain);
  const key = entry.itemId ?? id();
  const old = (
    await db.query("SELECT * FROM work_items WHERE brain=$1 AND id=$2", [
      p.brain,
      key,
    ])
  ).rows[0];
  if (entry.itemId && !old) throw unavailable();
  if (
    old &&
    (old.retired ||
      old.kind !== entry.kind ||
      (old.visibility === "private" && old.author !== p.actor))
  )
    throw unavailable();
  if (
    old &&
    p.grant &&
    (!(await readItems(db, p, entry.kind, key)).length ||
      (old.visibility === "private" && old.client_id !== p.grant.clientId))
  )
    throw unavailable();
  if ((old?.revision ?? 0) !== entry.baseRevision)
    throw new HttpError(
      409,
      "stale_revision",
      "The saved version changed. Review its current value.",
    );
  let immediate = !p.grant && direct;
  if (entry.kind === "memory" && entry.visibility === "private") {
    if (p.grant && entry.audience.length) throw forbidden();
    immediate = true;
  }
  if (entry.kind === "memory" && entry.visibility === "team") {
    const collection = (
      await db.query(
        "SELECT * FROM team_collections WHERE brain=$1 AND id=$2",
        [p.brain, entry.collectionId ?? ""],
      )
    ).rows[0];
    if (
      !collection ||
      (p.grant &&
        (collection.writer !== p.grant.clientId ||
          !p.grant.scopes.includes("memory:team")))
    )
      throw forbidden();
    entry.audience = collection.audience;
    immediate = true;
  }
  if (
    old?.visibility === "private" &&
    entry.visibility !== "private" &&
    p.grant
  )
    throw forbidden();
  if (!immediate) {
    const proposal = id();
    await db.query(
      "INSERT INTO work_proposals(brain,id,item,base_revision,entry,actor,client_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        p.brain,
        proposal,
        key,
        entry.baseRevision,
        entry,
        p.actor,
        p.grant?.clientId ?? "owner",
      ],
    );
    return {
      id: key,
      proposalId: proposal,
      status: "pending",
      visibility: entry.visibility,
    };
  }
  return writeItem(
    db,
    p.brain,
    key,
    entry,
    p.actor,
    p.grant?.clientId ?? old?.client_id ?? "owner",
  );
}
export async function writeItem(
  db: Db,
  brain: string,
  key: string,
  e: Entry,
  author: string,
  client: string,
) {
  const row = (
    await db.query(
      `INSERT INTO work_items(brain,id,kind,field_id,subject_id,title,value,visibility,author,client_id,audience,record_refs,source_refs,source_label)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(brain,id) DO UPDATE SET value=EXCLUDED.value,title=EXCLUDED.title,
    revision=work_items.revision+1,visibility=EXCLUDED.visibility,audience=EXCLUDED.audience,record_refs=EXCLUDED.record_refs,source_refs=EXCLUDED.source_refs,
    field_id=EXCLUDED.field_id,subject_id=EXCLUDED.subject_id,source_label=EXCLUDED.source_label,retired=false,updated_at=now() RETURNING revision`,
      [
        brain,
        key,
        e.kind,
        e.fieldId ?? null,
        e.subjectId ?? null,
        e.title,
        JSON.stringify(e.value),
        e.visibility,
        author,
        client,
        e.audience,
        e.recordRefs,
        e.sourceRefs,
        e.source,
      ],
    )
  ).rows[0];
  await db.query(
    "INSERT INTO work_history(brain,item,revision,entry,actor,source_label) VALUES($1,$2,$3,$4,$5,$6)",
    [brain, key, row.revision, e, author, e.source],
  );
  return {
    id: key,
    revision: row.revision,
    status: "saved",
    visibility: e.visibility,
    audience: e.audience,
  };
}
export async function reviewItem(
  db: Db,
  p: Principal,
  proposal: string,
  accept: boolean,
) {
  await requireOwner(db, p.brain, p.actor);
  await lockBrain(db, p.brain);
  const found = (
    await db.query(
      "SELECT * FROM work_proposals WHERE brain=$1 AND id=$2 AND status='pending' FOR UPDATE",
      [p.brain, proposal],
    )
  ).rows[0];
  if (!found) throw unavailable();
  if (accept) {
    const old = (
      await db.query(
        "SELECT revision,retired FROM work_items WHERE brain=$1 AND id=$2",
        [p.brain, found.item],
      )
    ).rows[0];
    if ((old?.revision ?? 0) !== found.base_revision || old?.retired)
      throw new HttpError(
        409,
        "stale_revision",
        "The saved version changed while this proposal was pending.",
      );
    if (!(await approvedRecords(db, p.brain, found.entry.recordRefs)))
      throw unavailable();
    await writeItem(
      db,
      p.brain,
      found.item,
      found.entry,
      found.actor,
      found.client_id,
    );
  }
  await db.query(
    "UPDATE work_proposals SET status=$3 WHERE brain=$1 AND id=$2",
    [p.brain, proposal, accept ? "accepted" : "rejected"],
  );
  return { id: found.item, status: accept ? "accepted" : "rejected" };
}
