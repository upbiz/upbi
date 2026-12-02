import { eligibleEvidence } from "./sync-evidence";
import { type Db, lockBrain } from "./db";
import { id, forbidden, bad, unavailable, HttpError } from "./common";
import { audit, grantSupport, requireOwner } from "./site-access";
import { readItems, saveItem, reviewItem } from "./items";
import {
  pairingCode,
  resolveConflict,
  syncManifest,
  unlinkWorkspaces,
} from "./sync";
import { queuePage } from "./website/store";
import { siteKey } from "./website/extract";
import { webUrl } from "./website/fetch";
import { z } from "zod";
import { extendScan } from "./billing/credits";
const strings = z.array(z.string().min(1).max(200)).max(250);
export async function management(db: Db, brain: string, actor: string) {
  await requireOwner(db, brain, actor);
  const b = (
    await db.query(
      'SELECT b.id,b.name,w.scan_mode AS "scanMode",w.run_id,w.start_url FROM brains b JOIN website_brains w ON w.brain=b.id WHERE b.id=$1',
      [brain],
    )
  ).rows[0];
  const rows = async (sql: string, args: unknown[] = [brain]) =>
    (await db.query(sql, args)).rows;
  const link = (
    await rows(
      "SELECT id,role,peer,peer_brain,last_synced,selected_sources,selected_memories,last_error FROM sync_links WHERE brain=$1 AND revoked_at IS NULL",
    )
  )[0];
  const conflicts = await rows(
    "SELECT name,local_digest,remote_digest,remote_value FROM sync_conflicts WHERE brain=$1",
  );
  if (link && conflicts.length) {
    const present = await syncManifest(db, { ...link, brain });
    for (const row of conflicts) row.local_value = present[row.name] ?? null;
  }
  const items = await readItems(db, { brain, actor });
  return {
    brain: b,
    records: await rows(
      "SELECT k.id,w.label FROM knowledge k JOIN website_records w ON w.brain=k.brain AND w.id=k.id WHERE k.brain=$1 AND k.approved AND k.visibility='grantable' ORDER BY w.position",
    ),
    items,
    fields: items.filter((x) => x.kind === "field"),
    hosts: await rows(
      "SELECT host,approved FROM scan_hosts WHERE brain=$1 ORDER BY host",
    ),
    proposals: await rows(
      "SELECT id,item,base_revision,entry,client_id,submitted_at FROM work_proposals WHERE brain=$1 AND status='pending' ORDER BY submitted_at DESC",
    ),
    sources: await rows(
      `SELECT s.id,s.label FROM sources s WHERE s.brain=$1 AND ${eligibleEvidence} ORDER BY s.label,s.id`,
    ),
    admins: await rows(
      'SELECT u.id,u.email FROM site_admins a JOIN "user" u ON u.id=a.user_id ORDER BY u.email',
      [],
    ),
    clients: await rows(
      "SELECT DISTINCT client_id AS id,client_id AS name FROM assistant_consents WHERE brain=$1 AND revoked_at IS NULL AND expires_at>now()",
    ),
    support: await rows(
      "SELECT id,admin_id,expires_at,reason FROM site_support_access WHERE brain=$1 AND revoked_at IS NULL AND expires_at>now()",
    ),
    collections: await rows(
      "SELECT id,title,writer,audience FROM team_collections WHERE brain=$1 ORDER BY title",
    ),
    sync: {
      linked: !!link?.peer_brain,
      role: link?.role,
      peer: link?.peer,
      lastSynced: link?.last_synced,
      lastError: link?.last_error,
      selectedSources: link?.selected_sources ?? [],
      selectedMemories: link?.selected_memories ?? [],
      conflicts,
      incomingMemories: await rows(
        "SELECT m.id,m.title,m.value FROM sync_memory_inbox m JOIN sync_links l ON l.brain=m.brain AND l.id=m.link_id AND l.revoked_at IS NULL WHERE m.brain=$1",
      ),
    },
    audit: await rows(
      "SELECT operation,created_at,actor FROM site_audit WHERE target=$1 ORDER BY seq DESC LIMIT 30",
    ),
  };
}
async function verifiedClients(db: Db, brain: string, input: unknown) {
  const clients = [...new Set(strings.parse(input))];
  if (
    clients.length !==
    (
      await db.query(
        "SELECT DISTINCT client_id FROM assistant_consents WHERE brain=$1 AND client_id=ANY($2) AND revoked_at IS NULL AND expires_at>now()",
        [brain, clients],
      )
    ).rowCount
  )
    throw bad();
  return clients;
}
export async function change(db: Db, brain: string, actor: string, body: any) {
  await requireOwner(db, brain, actor);
  await lockBrain(db, brain);
  const p = { brain, actor },
    op = body.action;
  if (op === "save") return saveItem(db, p, body.entry, !body.reviewFirst);
  if (op === "review")
    return reviewItem(db, p, body.proposalId, body.accept === true);
  if (op === "mode") {
    if (!["assistant", "shared", "upbi"].includes(body.mode)) throw bad();
    await db.query("UPDATE website_brains SET scan_mode=$2 WHERE brain=$1", [
      brain,
      body.mode,
    ]);
    if (body.mode !== "upbi") {
      await db.query(
        `UPDATE website_scan_schedules SET next_run_at=NULL,
          last_error=CASE WHEN last_status='running' THEN 'UPBI crawl and extraction was turned off.' ELSE last_error END,
          last_status=CASE WHEN last_status='running' THEN 'failed' ELSE last_status END
          WHERE brain=$1`,
        [brain],
      );
    }
    await db.query(
      "UPDATE website_pages SET status='queued',lease=NULL,lease_until=NULL WHERE brain=$1 AND status='reading'",
      [brain],
    );
    return { mode: body.mode };
  }
  if (op === "domain") {
    const host = siteKey(webUrl(body.host)),
      w = (
        await db.query(
          "SELECT run_id,start_url FROM website_brains WHERE brain=$1",
          [brain],
        )
      ).rows[0];
    if (!w.start_url) throw bad();
    const alreadyApproved = await db.query(
      "SELECT 1 FROM scan_hosts WHERE brain=$1 AND host=$2 AND approved",
      [brain, host],
    );
    if (alreadyApproved.rowCount) return { host };
    const primaryPending = await db.query(
      "SELECT 1 FROM website_pages WHERE brain=$1 AND run_id=$2 AND status IN ('reading','queued') LIMIT 1",
      [brain, w.run_id],
    );
    if (primaryPending.rowCount)
      throw new HttpError(
        409,
        "primary_pending",
        "Finish the current site before adding a domain.",
      );
    const run = await extendScan(db, brain, w.run_id, id(), actor);
    await db.query(
      "UPDATE website_brains SET scan_scope='site' WHERE brain=$1",
      [brain],
    );
    await db.query(
      "INSERT INTO scan_hosts(brain,host,approved) VALUES($1,$2,true) ON CONFLICT(brain,host) DO UPDATE SET approved=true",
      [brain, host],
    );
    const discoveries = (
      await db.query(
        "SELECT url,kind FROM scan_discoveries WHERE brain=$1 AND host=$2",
        [brain, host],
      )
    ).rows;
    for (const r of discoveries.length
      ? discoveries
      : [{ url: "https://" + host + "/", kind: "page" }])
      await queuePage(db, brain, run, r.url, host, 1000, null, r.kind);
    return { host };
  }
  if (op === "forget" || op === "share-memory") {
    const old = (
      await db.query(
        "SELECT * FROM work_items WHERE brain=$1 AND id=$2 AND kind='memory' AND NOT retired AND (visibility<>'private' OR author=$3) FOR UPDATE",
        [brain, body.itemId, actor],
      )
    ).rows[0];
    if (!old) throw unavailable();
    if (op === "forget") {
      if (old.revision !== body.revision)
        throw new HttpError(
          409,
          "stale_revision",
          "Refresh this memory before forgetting it.",
        );
      await db.query(
        "UPDATE work_items SET retired=true,value='null',revision=revision+1 WHERE brain=$1 AND id=$2",
        [brain, old.id],
      );
      await db.query("DELETE FROM work_history WHERE brain=$1 AND item=$2", [
        brain,
        old.id,
      ]);
    } else {
      if (old.visibility !== "private") throw bad();
      await db.query(
        "UPDATE work_items SET audience=$3,revision=revision+1 WHERE brain=$1 AND id=$2",
        [brain, old.id, await verifiedClients(db, brain, body.clientIds)],
      );
    }
    await audit(db, actor, op, brain);
    return {};
  }
  if (op === "collection") {
    const name = z.string().trim().min(1).max(130).parse(body.title);
    const [writer] = await verifiedClients(db, brain, [body.writer]);
    const audience = await verifiedClients(db, brain, body.audience);
    if (!audience.length) throw bad();
    const key = id();
    await db.query("INSERT INTO team_collections VALUES($1,$2,$3,$4,$5)", [
      brain,
      key,
      name,
      writer,
      audience,
    ]);
    return { id: key };
  }
  if (op === "support")
    return {
      id: await grantSupport(
        db,
        brain,
        actor,
        body.adminId,
        body.minutes,
        body.reason,
      ),
    };
  if (op === "end-support") {
    await db.query(
      "UPDATE site_support_access SET revoked_at=now() WHERE brain=$1 AND id=$2",
      [brain, body.id],
    );
    await audit(db, actor, "revoke support", brain);
    return {};
  }
  if (op === "pair-code") return pairingCode(db, brain, actor);
  if (op === "sync-choices") {
    const sources = strings.parse(body.sources),
      memories = strings.parse(body.memories);
    if (
      (
        await db.query(
          `SELECT s.id FROM sources s WHERE s.brain=$1 AND s.id=ANY($2) AND ${eligibleEvidence}`,
          [brain, sources],
        )
      ).rowCount !== sources.length ||
      (
        await db.query(
          "SELECT id FROM work_items WHERE brain=$1 AND kind='memory' AND visibility='team' AND NOT retired AND id=ANY($2)",
          [brain, memories],
        )
      ).rowCount !== memories.length
    )
      throw unavailable();
    const q = await db.query(
      "UPDATE sync_links SET selected_sources=$2,selected_memories=$3 WHERE brain=$1 AND revoked_at IS NULL",
      [brain, sources, memories],
    );
    if (!q.rowCount) throw unavailable();
    return {};
  }
  if (op === "resolve-sync") {
    await resolveConflict(db, brain, actor, body.name, body.choice);
    return {};
  }
  if (op === "unlink") return unlinkWorkspaces(db, brain, actor);
  throw bad();
}
