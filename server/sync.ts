import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { z } from "zod";
import {
  bad,
  digest,
  forbidden,
  hash,
  HttpError,
  id,
  secret,
  unavailable,
} from "./common";
import { type Db, transaction, lockBrain } from "./db";
import { audit, requireOwner } from "./site-access";
import { ensureRecord, valueData } from "./website/store";
import { evidence } from "./ingestion";
import { skillMetadata, writeItem } from "./items";
import { eligibleEvidence } from "./sync-evidence";
import {
  catalogValueReferences,
  findCatalogField,
  validateCatalogValue,
} from "./catalog";

const word = z.string().min(1).max(220);
const envelope = z.object({
  type: z.enum(["record", "skill", "field", "evidence", "team-memory"]),
  key: word,
  title: word,
  value: z.unknown(),
  fieldId: z.string().optional(),
  subject: z.string().optional(),
  refs: z.array(word).default([]),
  sources: z.array(word).default([]),
  recordKind: z.enum(["Company", "Offering", "Location", "Fact"]).optional(),
});
type Wire = z.infer<typeof envelope>;
type Manifest = Record<string, Wire>;
const checksum = (v: Wire | undefined | null) => (v ? digest(v) : "-");
function cipherKey() {
  const k = process.env.UPBI_SYNC_SECRET ?? process.env.BETTER_AUTH_SECRET;
  if (!k || k.length < 32)
    throw new HttpError(
      503,
      "sync_configuration",
      "Set the installation encryption secret.",
    );
  return createHash("sha256").update(k).digest();
}
function seal(text: string, brain: string) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", cipherKey(), iv);
  c.setAAD(Buffer.from(brain));
  return [
    iv,
    Buffer.concat([c.update(text, "utf8"), c.final()]),
    c.getAuthTag(),
  ]
    .map((x) => x.toString("base64url"))
    .join(".");
}
function unseal(text: string, brain: string) {
  const [iv, b, tag] = text.split(".").map((s) => Buffer.from(s, "base64url"));
  const c = createDecipheriv("aes-256-gcm", cipherKey(), iv);
  c.setAAD(Buffer.from(brain));
  c.setAuthTag(tag);
  return Buffer.concat([c.update(b), c.final()]).toString("utf8");
}
function cloudOrigin() {
  const raw = process.env.UPBI_CLOUD_URL;
  if (!raw)
    throw new HttpError(
      503,
      "cloud_url",
      "Configure UPBI_CLOUD_URL on this installation.",
    );
  const u = new URL(raw);
  if (
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash ||
    (u.protocol !== "https:" &&
      !(
        u.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(u.hostname)
      ))
  )
    throw bad();
  return u.origin;
}
// Keep an undelivered disconnect separate from the next pairing. The worker can
// retry it without giving the disconnected installation access to sync again.
export async function unlinkWorkspaces(db: Db, brain: string, actor: string) {
  await requireOwner(db, brain, actor);
  await lockBrain(db, brain);
  await db.query(
    `INSERT INTO sync_revocations(link_id,brain,peer,secret_cipher)
    SELECT id,brain,peer,secret_cipher FROM sync_links WHERE brain=$1 AND role='self'
    AND revoked_at IS NULL AND peer_brain IS NOT NULL AND secret_cipher IS NOT NULL
    ON CONFLICT(link_id) DO NOTHING`,
    [brain],
  );
  await db.query(
    `UPDATE sync_links SET revoked_at=now(),secret_hash=NULL,secret_cipher=NULL,
    pairing_hash=NULL,lease=NULL,lease_until=NULL,selected_sources='{}',selected_memories='{}' WHERE brain=$1`,
    [brain],
  );
  await db.query("DELETE FROM sync_conflicts WHERE brain=$1", [brain]);
  await audit(db, actor, "unlink workspaces", brain);
  return {};
}
export async function revokePeer(db: Db, token: string, linkId: string) {
  if (typeof linkId !== "string" || linkId.length > 120) throw bad();
  const link = (
    await db.query(
      "SELECT brain FROM sync_links WHERE id=$1 AND role='cloud' AND secret_hash=$2 AND revoked_at IS NULL",
      [linkId, hash(token)],
    )
  ).rows[0];
  if (link) {
    await lockBrain(db, link.brain);
    const revoked = await db.query(
      `UPDATE sync_links SET revoked_at=now(),secret_hash=NULL,pairing_hash=NULL,
      lease=NULL,lease_until=NULL,selected_sources='{}',selected_memories='{}'
      WHERE id=$1 AND role='cloud' AND secret_hash=$2 AND revoked_at IS NULL`,
      [linkId, hash(token)],
    );
    if (revoked.rowCount) {
      await db.query("DELETE FROM sync_conflicts WHERE brain=$1", [link.brain]);
      await audit(db, "paired installation", "unlink workspaces", link.brain);
    }
  }
  // Repeated deliveries acknowledge the same outcome after the credential is gone.
  return { acknowledged: true };
}
export async function deliverRevocations(brain?: string) {
  const rows = (
    await transaction(
      (db) =>
        db.query(
          "SELECT * FROM sync_revocations WHERE ($1::text IS NULL OR brain=$1) ORDER BY created_at LIMIT 8",
          [brain ?? null],
        ),
      true,
    )
  ).rows;
  let delivered = 0;
  for (const row of rows) {
    try {
      if (row.peer !== cloudOrigin()) continue;
      await post(
        "revoke",
        { id: row.link_id },
        unseal(row.secret_cipher, row.brain),
      );
      await transaction((db) =>
        db.query("DELETE FROM sync_revocations WHERE link_id=$1", [
          row.link_id,
        ]),
      );
      delivered++;
    } catch {
      /* Leave this encrypted credential queued for the next worker run. */
    }
  }
  return delivered;
}
async function post(path: string, body: object, token?: string) {
  const res = await fetch(cloudOrigin() + "/api/sync/" + path, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw new HttpError(
      res.status,
      "sync_peer",
      "The linked installation declined this exchange.",
    );
  return res.json();
}
export async function pairingCode(db: Db, brain: string, actor: string) {
  await requireOwner(db, brain, actor);
  await lockBrain(db, brain);
  const code = secret();
  const r = await db.query(
    `INSERT INTO sync_links(brain,id,role,pairing_hash,pairing_expires) VALUES($1,$2,'cloud',$3,now()+interval '10 minutes') ON CONFLICT(brain)
    DO UPDATE SET pairing_hash=EXCLUDED.pairing_hash,pairing_expires=EXCLUDED.pairing_expires,role='cloud',id=EXCLUDED.id,peer='',peer_brain=NULL,secret_hash=NULL,secret_cipher=NULL,revoked_at=NULL
    WHERE sync_links.revoked_at IS NOT NULL OR sync_links.peer_brain IS NULL RETURNING id`,
    [brain, id(), hash(code)],
  );
  if (!r.rowCount)
    throw new HttpError(
      409,
      "already_linked",
      "Disconnect the existing link before pairing.",
    );
  await db.query("DELETE FROM sync_baselines WHERE brain=$1", [brain]);
  await db.query("DELETE FROM sync_conflicts WHERE brain=$1", [brain]);
  await audit(db, actor, "create workspace pairing code", brain);
  return { code, expiresInMinutes: 10 };
}
export async function acceptPair(db: Db, body: any) {
  if (
    typeof body.code !== "string" ||
    !/^[-\w]{43}$/.test(body.secret) ||
    typeof body.brain !== "string" ||
    body.brain.length > 120
  )
    throw bad();
  const link = (
    await db.query(
      "SELECT * FROM sync_links WHERE role='cloud' AND pairing_hash=$1 AND pairing_expires>now() AND revoked_at IS NULL FOR UPDATE",
      [hash(body.code)],
    )
  ).rows[0];
  if (!link) throw unavailable();
  if (link.brain === body.brain && body.origin === process.env.UPBI_BASE_URL)
    throw bad();
  if (
    link.secret_hash &&
    (link.secret_hash !== hash(body.secret) || link.peer_brain !== body.brain)
  )
    throw unavailable();
  const origin = new URL(body.origin);
  if (origin.origin !== body.origin) throw bad();
  await db.query(
    "UPDATE sync_links SET secret_hash=$2,peer_brain=$3,peer=$4 WHERE brain=$1",
    [link.brain, hash(body.secret), body.brain, origin.origin],
  );
  await audit(db, "paired installation", "link workspaces", link.brain);
  return { brain: link.brain, id: link.id };
}
export async function connectCloud(brain: string, actor: string, code: string) {
  if (typeof code !== "string" || code.length !== 43) throw bad();
  const credential = await transaction(async (db) => {
    await requireOwner(db, brain, actor);
    await lockBrain(db, brain);
    const existing = (
      await db.query(
        "SELECT * FROM sync_links WHERE brain=$1 AND revoked_at IS NULL",
        [brain],
      )
    ).rows[0];
    if (existing?.peer_brain || existing?.role === "cloud")
      throw new HttpError(
        409,
        "already_linked",
        "This brain already has a link.",
      );
    if (existing?.secret_cipher && existing.pairing_hash === hash(code))
      return unseal(existing.secret_cipher, brain);
    const key = secret();
    await db.query(
      `INSERT INTO sync_links(brain,id,role,peer,secret_cipher,pairing_hash) VALUES($1,$2,'self',$3,$4,$5) ON CONFLICT(brain)
      DO UPDATE SET id=EXCLUDED.id,role='self',peer=EXCLUDED.peer,peer_brain=NULL,secret_cipher=EXCLUDED.secret_cipher,pairing_hash=EXCLUDED.pairing_hash,revoked_at=NULL`,
      [brain, id(), cloudOrigin(), seal(key, brain), hash(code)],
    );
    await db.query("DELETE FROM sync_baselines WHERE brain=$1", [brain]);
    await db.query("DELETE FROM sync_conflicts WHERE brain=$1", [brain]);
    return key;
  });
  const remote = await post("pair", {
    code,
    brain,
    origin: new URL(process.env.UPBI_BASE_URL!).origin,
    secret: credential,
  });
  await transaction(async (db) => {
    await requireOwner(db, brain, actor);
    const q = await db.query(
      "UPDATE sync_links SET id=$2,peer_brain=$3,pairing_hash=NULL WHERE brain=$1 AND pairing_hash=$4 AND revoked_at IS NULL",
      [brain, remote.id, remote.brain, hash(code)],
    );
    if (!q.rowCount) throw forbidden();
    await audit(db, actor, "link cloud workspace", brain);
  });
}
function portableValue(
  type: string,
  value: unknown,
  mapRecord: (id: string) => string,
  mapSource: (id: string) => string,
): unknown {
  if (type === "skill" && typeof value === "string")
    return value.replace(
      /upbi:record\/([A-Za-z0-9_.:-]+)/g,
      (_, id) => "upbi:record/" + mapRecord(id),
    );
  if (type !== "field") return value;
  const convert = (v: unknown): unknown => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    const result = { ...v } as Record<string, unknown>;
    for (const k of ["recordId", "itemId", "sourceId"])
      if (typeof result[k] === "string")
        result[k] =
          k === "sourceId"
            ? mapSource(result[k] as string)
            : mapRecord(result[k] as string);
    return result;
  };
  return Array.isArray(value) ? value.map(convert) : convert(value);
}
async function keyMap(db: Db, brain: string) {
  const rows = (
    await db.query(
      "SELECT id,natural_key FROM website_records WHERE brain=$1",
      [brain],
    )
  ).rows;
  return new Map<string, string>(
    rows.map((r) => [r.id, "record:" + r.natural_key]),
  );
}
export async function syncManifest(db: Db, link: any): Promise<Manifest> {
  const brain = link.brain,
    m: Manifest = Object.create(null),
    names = await keyMap(db, brain);
  const records = (
    await db.query(
      "SELECT w.*,k.data FROM website_records w JOIN knowledge k ON k.brain=w.brain AND k.id=w.id WHERE w.brain=$1 AND k.approved AND k.visibility='grantable'",
      [brain],
    )
  ).rows;
  for (const r of records) {
    const key = names.get(r.id)!;
    m[key] = {
      type: "record",
      key,
      title: r.label,
      value: r.data.body ?? r.data.name,
      recordKind: r.kind,
      refs: [],
      sources: [],
    };
  }
  const sources = (
    await db.query(
      `SELECT s.*,e.external_id FROM sources s LEFT JOIN sync_evidence e ON e.brain=s.brain AND e.local_id=s.id AND e.link_id=$3 WHERE s.brain=$1 AND s.active AND ((s.id=ANY($2) AND ${eligibleEvidence}) OR e.external_id IS NOT NULL)`,
      [brain, link.selected_sources, link.id],
    )
  ).rows;
  const sourceKeys = new Map<string, string>();
  for (const s of sources) {
    const key = s.external_id ?? "evidence:" + s.id;
    sourceKeys.set(s.id, key);
    m[key] = {
      key,
      type: "evidence",
      title: s.label,
      value: s.excerpt,
      refs: [],
      sources: [],
    };
  }
  const items = (
    await db.query(
      "SELECT * FROM work_items WHERE brain=$1 AND NOT retired AND ((visibility='company' AND kind IN ('field','skill')) OR (kind='memory' AND visibility='team' AND id=ANY($2)))",
      [brain, link.selected_memories],
    )
  ).rows;
  for (const v of items)
    names.set(
      v.id,
      (v.kind === "memory" ? "team-memory" : v.kind) + ":" + v.id,
    );
  for (const v of items) {
    const key = names.get(v.id)!,
      refs = v.record_refs.map((r: string) => names.get(r)),
      sources = v.source_refs.map((r: string) => sourceKeys.get(r));
    if (
      refs.some((r: string) => !r) ||
      sources.some((r: string) => !r) ||
      (v.subject_id && !names.get(v.subject_id))
    )
      continue;
    // A Skill with installation-local links travels only if every reference is also selected.
    m[key] = {
      type: v.kind === "memory" ? "team-memory" : v.kind,
      key,
      title: v.title,
      value: portableValue(
        v.kind,
        v.value,
        (r) => names.get(r)!,
        (s) => sourceKeys.get(s)!,
      ),
      ...(v.field_id ? { fieldId: v.field_id } : {}),
      ...(v.subject_id ? { subject: names.get(v.subject_id) } : {}),
      refs,
      sources,
    };
  }
  for (const r of (
    await db.query(
      "SELECT * FROM sync_memory_inbox WHERE brain=$1 AND link_id=$2",
      [brain, link.id],
    )
  ).rows)
    m[r.id] = r.value;
  // Remove records whose required linked contents are absent from the authorized projection.
  let changed = true;
  while (changed) {
    changed = false;
    for (const v of Object.values(m))
      if (
        [...v.refs, ...v.sources, ...(v.subject ? [v.subject] : [])].some(
          (k) => !m[k],
        )
      ) {
        delete m[v.key];
        changed = true;
      }
  }
  return m;
}
async function apply(db: Db, brain: string, name: string, v: Wire | null) {
  const sep = name.indexOf(":"),
    type = name.slice(0, sep),
    key = name.slice(sep + 1);
  if (
    !["record", "skill", "field", "evidence", "team-memory"].includes(type) ||
    !key ||
    key.length > 170 ||
    (v && (v.key !== name || v.type !== type))
  )
    throw bad();
  if (type === "record") {
    if (!v) {
      await db.query(
        "UPDATE knowledge k SET approved=false,revision=revision+1 FROM website_records w WHERE w.brain=$1 AND w.natural_key=$2 AND k.id=w.id AND k.brain=w.brain",
        [brain, key],
      );
      return;
    }
    if (
      typeof v.value !== "string" ||
      v.value.length > 2500 ||
      !v.recordKind ||
      (key === "company" && v.recordKind !== "Company")
    )
      throw bad();
    const src = await evidence(
      db,
      brain,
      "Approved on linked workspace",
      "Workspace synchronization",
    );
    const rid = await ensureRecord(
      db,
      brain,
      key,
      v.recordKind,
      v.title,
      v.value,
      src,
    );
    const updated = await db.query(
      "UPDATE knowledge SET approved=true,revision=revision+1,data=$3,source_id=$4 WHERE brain=$1 AND id=$2 AND visibility='grantable' RETURNING revision",
      [brain, rid, valueData(v.recordKind, v.value, brain), src],
    );
    if (!updated.rowCount) throw forbidden();
    await db.query(
      "INSERT INTO record_history(brain,record_id,revision,value,source_id,reviewer) VALUES($1,$2,$3,$4,$5,'Linked workspace')",
      [brain, rid, updated.rows[0].revision, JSON.stringify(v.value), src],
    );
    if (key === "company")
      await db.query("UPDATE brains SET name=$2 WHERE id=$1", [brain, v.value]);
    return;
  }
  if (type === "evidence") {
    const prev = (
      await db.query(
        "SELECT local_id FROM sync_evidence WHERE brain=$1 AND external_id=$2",
        [brain, name],
      )
    ).rows[0]?.local_id;
    if (!v) {
      if (prev)
        await db.query(
          "UPDATE sources SET active=false WHERE brain=$1 AND id=$2",
          [brain, prev],
        );
      return;
    }
    if (typeof v.value !== "string" || v.value.length > 20000) throw bad();
    if (prev)
      await db.query(
        "UPDATE sources SET label=$3,excerpt=$4,active=true WHERE brain=$1 AND id=$2",
        [brain, prev, v.title, v.value],
      );
    else {
      const sid = await evidence(db, brain, v.title, v.value);
      await db.query(
        "INSERT INTO sync_evidence(brain,external_id,local_id,link_id) VALUES($1,$2,$3,(SELECT id FROM sync_links WHERE brain=$1))",
        [brain, name, sid],
      );
    }
    return;
  }
  if (type === "team-memory") {
    if (!v) {
      await db.query("DELETE FROM sync_memory_inbox WHERE brain=$1 AND id=$2", [
        brain,
        name,
      ]);
      return;
    }
    if (typeof v.value !== "string" || v.value.length > 16000) throw bad();
    await db.query(
      "INSERT INTO sync_memory_inbox(brain,id,title,value,link_id) VALUES($1,$2,$3,$4,(SELECT id FROM sync_links WHERE brain=$1)) ON CONFLICT(brain,id) DO UPDATE SET title=EXCLUDED.title,value=EXCLUDED.value,link_id=EXCLUDED.link_id",
      [brain, name, v.title, v],
    );
    return;
  }
  if (!v) {
    await db.query(
      "UPDATE work_items SET retired=true,revision=revision+1 WHERE brain=$1 AND id=$2 AND visibility='company'",
      [brain, key],
    );
    return;
  }
  if (
    (
      await db.query(
        "SELECT 1 FROM work_items WHERE brain=$1 AND id=$2 AND (visibility<>'company' OR kind<>$3)",
        [brain, key, type],
      )
    ).rowCount
  )
    throw forbidden();
  if (
    type === "skill" &&
    skillMetadata(v.value).refs.some((ref) => !v.refs.includes(ref))
  )
    throw bad();
  if (
    type === "field" &&
    (!v.fieldId ||
      !findCatalogField(v.fieldId) ||
      !validateCatalogValue(v.fieldId, v.value))
  )
    throw bad();
  if (type === "field") {
    if (!v.subject || !v.refs.includes(v.subject)) throw bad();
    const refs = catalogValueReferences(v.fieldId!, v.value);
    if (
      refs.recordIds.some((ref) => !v.refs.includes(ref)) ||
      refs.sourceIds.some((ref) => !v.sources.includes(ref))
    )
      throw bad();
  }
  const names = await keyMap(db, brain),
    lookup = (s: string) =>
      [...names].find(([, name]) => name === s)?.[0] ??
      s.replace(/^(field|skill):/, "");
  const localSources = new Map<string, string>();
  const sourceRefs: string[] = [];
  for (const s of v.sources) {
    const src = (
      await db.query(
        "SELECT local_id FROM sync_evidence WHERE brain=$1 AND external_id=$2",
        [brain, s],
      )
    ).rows[0];
    if (!src) throw bad();
    sourceRefs.push(src.local_id);
    localSources.set(s, src.local_id);
  }
  await writeItem(
    db,
    brain,
    key,
    {
      kind: type as "field" | "skill",
      title: v.title,
      value: portableValue(type, v.value, lookup, (r) => localSources.get(r)!),
      visibility: "company",
      audience: [],
      baseRevision: 0,
      source: "Approved on linked workspace",
      recordRefs: v.refs.map(lookup),
      sourceRefs,
      subjectId: v.subject ? lookup(v.subject) : undefined,
      fieldId: v.fieldId,
    },
    "sync",
    "sync",
  );
}
function order(names: string[]) {
  const first = (k: string) =>
    k.startsWith("evidence:") ? 0 : k.startsWith("record:") ? 1 : 2;
  return names.sort((a, b) => first(a) - first(b) || a.localeCompare(b));
}
async function conflict(
  db: Db,
  brain: string,
  k: string,
  l: string,
  r: string,
  v: Wire | null,
) {
  await db.query(
    "INSERT INTO sync_conflicts(brain,name,local_digest,remote_digest,remote_value) VALUES($1,$2,$3,$4,$5) ON CONFLICT(brain,name) DO UPDATE SET local_digest=EXCLUDED.local_digest,remote_digest=EXCLUDED.remote_digest,remote_value=EXCLUDED.remote_value,created_at=now()",
    [brain, k, l, r, v],
  );
}
export async function remoteExchange(db: Db, token: string, body: any) {
  const target = (
    await db.query(
      "SELECT brain FROM sync_links WHERE id=$1 AND secret_hash=$2 AND role='cloud' AND revoked_at IS NULL",
      [body.id, hash(token)],
    )
  ).rows[0];
  if (!target) throw forbidden();
  await lockBrain(db, target.brain);
  const link = (
    await db.query(
      "SELECT * FROM sync_links WHERE id=$1 AND secret_hash=$2 AND role='cloud' AND revoked_at IS NULL AND NOT EXISTS(SELECT 1 FROM site_workspace_status s WHERE s.brain=sync_links.brain AND suspended) FOR UPDATE",
      [body.id, hash(token)],
    )
  ).rows[0];
  if (!link) throw forbidden();
  const incoming = z.record(z.string(), envelope).parse(body.objects),
    base = z.record(z.string(), z.string()).parse(body.base);
  const current = await syncManifest(db, link),
    send: Manifest = Object.create(null),
    clashes: string[] = [];
  for (const k of order([
    ...new Set([
      ...Object.keys(current),
      ...Object.keys(incoming),
      ...Object.keys(base),
    ]),
  ])) {
    const a = checksum(incoming[k]),
      b = checksum(current[k]),
      old = base[k] ?? "-";
    if (a !== b && b === old) {
      await apply(db, link.brain, k, incoming[k] ?? null);
      if (incoming[k]) send[k] = incoming[k];
    } else {
      if (current[k]) send[k] = current[k];
      if (a !== b && a !== old) {
        clashes.push(k);
        await conflict(db, link.brain, k, b, a, incoming[k] ?? null);
      }
    }
    if (!clashes.includes(k))
      await db.query("DELETE FROM sync_conflicts WHERE brain=$1 AND name=$2", [
        link.brain,
        k,
      ]);
  }
  await db.query(
    "UPDATE sync_links SET last_synced=now(),last_error=NULL WHERE brain=$1",
    [link.brain],
  );
  return { objects: send, conflicts: clashes };
}
export async function synchronize(brain: string, actor?: string) {
  const lease = id();
  const start = await transaction(async (db) => {
    if (actor) await requireOwner(db, brain, actor);
    await lockBrain(db, brain);
    const link = (
      await db.query(
        "SELECT * FROM sync_links WHERE brain=$1 AND role='self' AND revoked_at IS NULL AND peer_brain IS NOT NULL AND NOT EXISTS(SELECT 1 FROM site_workspace_status s WHERE s.brain=$1 AND suspended)",
        [brain],
      )
    ).rows[0];
    if (!link || link.peer !== cloudOrigin()) throw unavailable();
    const held = await db.query(
      "UPDATE sync_links SET lease=$2,lease_until=now()+interval '90 seconds' WHERE brain=$1 AND (lease_until IS NULL OR lease_until<now()) AND revoked_at IS NULL RETURNING id",
      [brain, lease],
    );
    if (!held.rowCount)
      throw new HttpError(409, "sync_busy", "Another sync is in progress.");
    const base = Object.fromEntries(
      (
        await db.query(
          "SELECT name,digest FROM sync_baselines WHERE brain=$1",
          [brain],
        )
      ).rows.map((r) => [r.name, r.digest]),
    );
    return { link, objects: await syncManifest(db, link), base };
  });
  try {
    const result = await post(
      "exchange",
      { id: start.link.id, objects: start.objects, base: start.base },
      unseal(start.link.secret_cipher, brain),
    );
    const remote = z.record(z.string(), envelope).parse(result.objects),
      clashes = new Set(z.array(z.string()).parse(result.conflicts));
    return await transaction(async (db) => {
      await lockBrain(db, brain);
      if (actor) await requireOwner(db, brain, actor);
      const live = (
        await db.query(
          "SELECT * FROM sync_links WHERE brain=$1 AND id=$2 AND lease=$3 AND revoked_at IS NULL FOR UPDATE",
          [brain, start.link.id, lease],
        )
      ).rows[0];
      if (!live) throw forbidden();
      const now = await syncManifest(db, live);
      for (const k of order([
        ...new Set([
          ...Object.keys(start.objects),
          ...Object.keys(remote),
          ...Object.keys(start.base),
        ]),
      ])) {
        const sent = checksum(start.objects[k]),
          local = checksum(now[k]),
          next = checksum(remote[k]);
        if (clashes.has(k) || (local !== sent && local !== next)) {
          await conflict(db, brain, k, local, next, remote[k] ?? null);
          continue;
        }
        if (local !== next) await apply(db, brain, k, remote[k] ?? null);
        await db.query(
          "INSERT INTO sync_baselines VALUES($1,$2,$3) ON CONFLICT(brain,name) DO UPDATE SET digest=EXCLUDED.digest",
          [brain, k, next],
        );
        await db.query(
          "DELETE FROM sync_conflicts WHERE brain=$1 AND name=$2",
          [brain, k],
        );
      }
      await db.query(
        "UPDATE sync_links SET last_synced=now(),last_error=NULL WHERE brain=$1",
        [brain],
      );
      return { synced: true, conflicts: clashes.size };
    });
  } finally {
    await transaction((db) =>
      db.query(
        "UPDATE sync_links SET lease=NULL,lease_until=NULL WHERE brain=$1 AND lease=$2",
        [brain, lease],
      ),
    );
  }
}
export async function resolveConflict(
  db: Db,
  brain: string,
  actor: string,
  name: string,
  choice: string,
) {
  await requireOwner(db, brain, actor);
  await lockBrain(db, brain);
  const c = (
    await db.query(
      "SELECT * FROM sync_conflicts WHERE brain=$1 AND name=$2 FOR UPDATE",
      [brain, name],
    )
  ).rows[0];
  if (!c || !["local", "remote"].includes(choice)) throw bad();
  const link = (
    await db.query(
      "SELECT * FROM sync_links WHERE brain=$1 AND revoked_at IS NULL",
      [brain],
    )
  ).rows[0];
  if (!link) throw unavailable();
  if (checksum((await syncManifest(db, link))[name]) !== c.local_digest)
    throw new HttpError(
      409,
      "stale_conflict",
      "Run sync again before resolving this conflict.",
    );
  if (choice === "remote") await apply(db, brain, name, c.remote_value);
  if (link.role === "self")
    await db.query(
      "INSERT INTO sync_baselines VALUES($1,$2,$3) ON CONFLICT(brain,name) DO UPDATE SET digest=EXCLUDED.digest",
      [brain, name, c.remote_digest],
    );
  else if (choice === "local")
    throw new HttpError(
      409,
      "peer_resolution",
      "Keep this Cloud value by choosing the Cloud version on the self-hosted installation.",
    );
  await db.query("DELETE FROM sync_conflicts WHERE brain=$1 AND name=$2", [
    brain,
    name,
  ]);
  await audit(db, actor, "resolve sync conflict", name);
}
