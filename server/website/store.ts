import type { Db } from "../db";
import { lockBrain, transaction } from "../db";
import {
  bad,
  forbidden,
  hash,
  HttpError,
  id,
  secret,
  unavailable,
  type Brain,
} from "../common";
import { evidence } from "../ingestion";
import { activeGrants } from "../permissions";
import { siteKey, compact, type Candidate, type WebsitePage } from "./extract";
import { webUrl, readWebsitePage } from "./fetch";
import { addModelObservations } from "./model";
import { queueLinks } from "../scan-plan";
import type { WebsiteBrain, WebRecord, WebPage, Finding } from "./types";

export async function membership(db: Db, brain: string, actor: string) {
  const r = (
    await db.query(
      `SELECT b.id,b.name,b.issuer,w.site_key,w.start_url,w.run_id,w.gap_deferred,w.started_at,w.scan_mode,m.role
    FROM website_brains w JOIN brains b ON b.id=w.brain JOIN website_members m ON m.brain=w.brain
    WHERE w.brain=$1 AND m.actor=$2 AND NOT EXISTS(SELECT 1 FROM site_workspace_status st WHERE st.brain=w.brain AND st.suspended)`,
      [brain, actor],
    )
  ).rows[0];
  if (!r) throw unavailable();
  return r;
}
export function ownerOnly(member: { role: string }) {
  if (member.role !== "owner") throw forbidden();
}
export function valueData(kind: string, value: string, brain: string) {
  return kind === "Fact" ? { body: value, about: [brain] } : { name: value };
}
export async function ensureRecord(
  db: Db,
  brain: string,
  key: string,
  kind: string,
  label: string,
  value: string,
  source: string,
  approved = false,
) {
  const old = (
    await db.query(
      "SELECT id FROM website_records WHERE brain=$1 AND natural_key=$2",
      [brain, key],
    )
  ).rows[0];
  if (old) return old.id as string;
  const rid = key === "company" ? brain : id();
  const type = (
    {
      Company: "Organization",
      Offering: "Service",
      Location: "Place",
      Fact: "KnowledgeEntry",
    } as Record<string, string>
  )[kind];
  await db.query(
    "INSERT INTO knowledge(brain,id,type,data,source_id,approved) VALUES($1,$2,$3,$4,$5,$6)",
    [brain, rid, type, valueData(kind, value, brain), source, approved],
  );
  await db.query(
    "INSERT INTO website_records(brain,id,natural_key,kind,label) VALUES($1,$2,$3,$4,$5)",
    [brain, rid, key, kind, label],
  );
  if (approved)
    await db.query(
      "INSERT INTO record_history(brain,record_id,revision,value,source_id,reviewer) VALUES($1,$2,1,$3,$4,'Workspace owner')",
      [brain, rid, JSON.stringify(value), source],
    );
  return rid;
}
export async function queuePage(
  db: Db,
  brain: string,
  run: string,
  url: string,
  title: string,
  position: number,
  parent: string | null,
  kind: "page" | "sitemap" = "page",
) {
  await db.query(
    `INSERT INTO website_pages(brain,id,run_id,url,title,position,parent_id,status,document_kind) VALUES($1,$2,$3,$4,$5,$6,$7,'queued',$8)
    ON CONFLICT(brain,url) DO UPDATE SET run_id=EXCLUDED.run_id,position=EXCLUDED.position,parent_id=EXCLUDED.parent_id,status='queued',lease=NULL,lease_until=NULL,error=NULL WHERE website_pages.run_id<>EXCLUDED.run_id`,
    [brain, id(), run, url, title, position, parent, kind],
  );
}
export async function startCompany(
  db: Db,
  origin: string,
  actor: string,
  input: { website?: unknown; name?: unknown },
) {
  const url = input.website ? webUrl(input.website) : null,
    site = url ? siteKey(url) : null;
  const name = site ?? compact(input.name, 100);
  if (!name) throw bad();
  if (site) await lockBrain(db, origin + "/" + site);
  const prior = site
    ? (
        await db.query(
          "SELECT brain FROM website_brains WHERE issuer=$1 AND site_key=$2",
          [origin, site],
        )
      ).rows[0]
    : null;
  const brain = prior?.brain ?? id();
  if (!prior) {
    const run = id();
    await db.query(
      "INSERT INTO brains(id,issuer,name,owner_hash) VALUES($1,$2,$3,$4)",
      [brain, origin, name, hash(secret())],
    );
    await db.query(
      "INSERT INTO website_brains(brain,issuer,site_key,start_url,run_id) VALUES($1,$2,$3,$4,$5)",
      [brain, origin, site, url?.href ?? null, run],
    );
    const src = await evidence(
      db,
      brain,
      url ? "Website submission" : "Manual entry",
      url?.href ?? name,
    );
    await ensureRecord(
      db,
      brain,
      "company",
      "Company",
      "Company name",
      name,
      src,
      !url,
    );
    await ensureRecord(
      db,
      brain,
      "contact",
      "Fact",
      "Customer contact",
      "",
      src,
    );
    if (url) await queuePage(db, brain, run, url.href, url.hostname, 0, null);
  }
  await db.query(
    "INSERT INTO website_members(brain,actor,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
    [brain, actor, !prior && !url ? "owner" : "contributor"],
  );
  return brain as string;
}
export async function snapshot(
  db: Db,
  brain: string,
  actor: string,
): Promise<WebsiteBrain> {
  const m = await membership(db, brain, actor),
    owner = m.role === "owner";
  const pages = (
    await db.query(
      `SELECT p.id,p.title,p.url,p.parent_id AS "parentId",p.status,p.error,s.excerpt
    FROM website_pages p LEFT JOIN sources s ON s.brain=p.brain AND s.id=p.evidence_id AND s.active WHERE p.brain=$1 AND p.run_id=$2 ORDER BY p.position,p.id`,
      [brain, m.run_id],
    )
  ).rows as WebPage[];
  const finds = (
    await db.query(
      `SELECT f.id,f.record_id,f.value,f.status,s.label AS source,s.excerpt,p.url,
      CASE WHEN f.actor IS NULL THEN 'Website' WHEN f.actor=$2 THEN 'You' ELSE 'Contributor' END AS author,f.observed_at
    FROM website_findings f JOIN sources s ON s.brain=f.brain AND s.id=f.source_id AND s.active
    LEFT JOIN website_pages p ON p.brain=f.brain AND p.id=f.page_id
    WHERE f.brain=$1 AND ($3 OR f.actor IS NULL OR f.actor=$2) ORDER BY f.observed_at DESC,f.id`,
      [brain, actor, owner],
    )
  ).rows;
  const rows = (
    await db.query(
      `SELECT w.*,k.data,k.approved,k.revision FROM website_records w JOIN knowledge k ON k.brain=w.brain AND k.id=w.id WHERE w.brain=$1 ORDER BY w.position`,
      [brain],
    )
  ).rows;
  const records: WebRecord[] = rows.flatMap((r) => {
    const visible = finds.filter((f) => f.record_id === r.id);
    if (
      !owner &&
      !["company", "contact"].includes(r.natural_key) &&
      !visible.length
    )
      return [];
    // Only the verified reviewer sees privately approved values. Contributors see their own and website evidence.
    const value =
      owner && r.approved
        ? (r.data.name ?? r.data.body)
        : (visible.find((f) => f.status !== "dismissed")?.value ??
          (r.natural_key === "company" ? (m.site_key ?? m.name) : ""));
    return [
      {
        id: r.id,
        kind: r.kind,
        label: r.label,
        value,
        approved: owner ? r.approved : false,
        revision: owner ? r.revision : 0,
        findings: visible.map(
          (f) =>
            ({
              id: f.id,
              value: f.value,
              status: owner ? f.status : "pending",
              source: f.source,
              excerpt: f.excerpt,
              url: f.url,
              author: f.author,
              at: f.observed_at.toISOString(),
            }) as Finding,
        ),
      },
    ];
  });
  const companies = (
    await db.query(
      `SELECT b.id,CASE WHEN m.role='owner' THEN b.name ELSE coalesce(w.site_key,b.name) END AS name
    FROM website_members m JOIN brains b ON b.id=m.brain JOIN website_brains w ON w.brain=b.id WHERE m.actor=$1 AND b.issuer=$2 ORDER BY m.joined_at DESC LIMIT 40`,
      [actor, m.issuer],
    )
  ).rows as { id: string; name: string }[];
  const grants = owner
    ? (await activeGrants(db, brain)).map((g) => ({
        id: g.id,
        appName: g.app_name,
        readRecordIds: g.scope.readRecordIds,
        expiresAt: g.expires_at.toISOString(),
      }))
    : [];
  const claimed =
    (
      await db.query(
        "SELECT 1 FROM website_members WHERE brain=$1 AND role='owner'",
        [brain],
      )
    ).rowCount === 1;
  return {
    id: brain,
    name: records.find((r) => r.id === brain)?.value || m.name,
    site: m.site_key,
    url: m.start_url,
    role: m.role,
    claimed,
    run: m.run_id,
    scanMode: m.scan_mode,
    deferred: owner && m.gap_deferred,
    pages,
    records,
    questionId: rows.find((r) => r.natural_key === "contact").id,
    companies,
    grants,
  };
}
export async function rescan(
  db: Db,
  brain: string,
  actor: string,
  input?: unknown,
) {
  await lockBrain(db, brain);
  const m = await membership(db, brain, actor);
  let url = m.start_url ? webUrl(m.start_url) : null;
  if (input) {
    const next = webUrl(input);
    if (url && siteKey(url) !== siteKey(next))
      throw new HttpError(
        400,
        "different_site",
        "Choose a page from the same business website.",
      );
    if (!url) ownerOnly(m);
    url = next;
  }
  if (!url) throw bad();
  if (input && !m.site_key) {
    ownerOnly(m);
    const site = siteKey(url);
    await lockBrain(db, m.issuer + "/" + site);
    const other = await db.query(
      "SELECT 1 FROM website_brains WHERE issuer=$1 AND site_key=$2 AND brain<>$3",
      [m.issuer, site, brain],
    );
    if (other.rowCount)
      throw new HttpError(
        409,
        "site_binding",
        "This website already has a brain. Open it to continue.",
      );
    await db.query("UPDATE website_brains SET site_key=$2 WHERE brain=$1", [
      brain,
      site,
    ]);
  }
  const busy = await db.query(
    "SELECT 1 FROM website_pages WHERE brain=$1 AND run_id=$2 AND status IN ('queued','reading') LIMIT 1",
    [brain, m.run_id],
  );
  if (busy.rowCount) return;
  if (
    m.role !== "owner" &&
    Date.now() - new Date(m.started_at).valueOf() < 20000 &&
    m.start_url
  )
    throw new HttpError(429, "try_later", "Try another scan in a moment.");
  const run = id();
  await db.query(
    "UPDATE website_brains SET run_id=$2,model_calls=0,started_at=now(),start_url=coalesce(start_url,$3) WHERE brain=$1",
    [brain, run, url.href],
  );
  await queuePage(db, brain, run, url.href, url.hostname, 0, null);
}
export async function observe(
  db: Db,
  brain: string,
  page: string,
  source: string,
  c: Candidate,
) {
  const rid = await ensureRecord(
    db,
    brain,
    c.key,
    c.kind,
    c.label,
    c.value,
    source,
  );
  const record = (
    await db.query(
      "SELECT approved,data FROM knowledge WHERE brain=$1 AND id=$2",
      [brain, rid],
    )
  ).rows[0];
  const accepted =
    record.approved && (record.data.name ?? record.data.body) === c.value;
  await db.query(
    `INSERT INTO website_findings(brain,id,record_id,source_id,page_id,value,status) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(brain,record_id,page_id,value) WHERE page_id IS NOT NULL DO UPDATE SET observed_at=now(),source_id=EXCLUDED.source_id,status=CASE WHEN website_findings.status=\'dismissed\' THEN website_findings.status ELSE EXCLUDED.status END`,
    [
      brain,
      id(),
      rid,
      source,
      page,
      c.value,
      accepted ? "accepted" : "pending",
    ],
  );
}
export async function scanNext(
  brain: string,
  actor: string,
  read = readWebsitePage,
) {
  const lease = await transaction(async (db) => {
    await lockBrain(db, brain);
    const m = await membership(db, brain, actor);
    if (m.scan_mode === "assistant") return null;
    const row = (
      await db.query(
        `SELECT p.*,s.excerpt FROM website_pages p LEFT JOIN sources s ON s.brain=p.brain AND s.id=p.evidence_id AND s.active WHERE p.brain=$1 AND p.run_id=$2 AND (p.status IN ('queued','reading') OR ($3='upbi' AND p.status='read' AND NOT p.extracted)) ORDER BY p.position,p.id LIMIT 1`,
        [brain, m.run_id, m.scan_mode],
      )
    ).rows[0];
    if (!row || (row.lease && row.lease_until > new Date())) return null;
    const key = id();
    await db.query(
      "UPDATE website_pages SET status=CASE WHEN status='read' THEN status ELSE 'reading' END,lease=$3,lease_until=now()+interval '45 seconds' WHERE brain=$1 AND id=$2",
      [brain, row.id, key],
    );
    return {
      page: row.id as string,
      saved:
        row.status === "read"
          ? ((row.parsed_public ?? {
              url: row.url,
              title: row.title,
              excerpt: row.excerpt ?? row.title,
              candidates: [],
              links: [],
            }) as WebsitePage)
          : null,
      source: row.evidence_id as string | null,
      kind: row.document_kind as "page" | "sitemap",
      url: row.url as string,
      root: m.start_url as string,
      mode: m.scan_mode as string,
      home: row.position === 0 && row.url === m.start_url,
      run: m.run_id as string,
      key,
    };
  });
  if (!lease) return;
  let page: WebsitePage | undefined,
    reason = "";
  try {
    page = lease.saved ?? (await read(lease.url, lease.home, lease.kind));
    if (lease.mode === "upbi" && lease.kind === "page")
      page = await addModelObservations(brain, lease.run, page);
  } catch (e) {
    reason = e instanceof HttpError ? e.message : "Could not read this page.";
  }
  await transaction(async (db) => {
    await lockBrain(db, brain);
    const active = await db.query(
      "SELECT 1 FROM website_pages WHERE brain=$1 AND id=$2 AND run_id=$3 AND lease=$4 AND EXISTS (SELECT 1 FROM website_brains w WHERE w.brain=$1 AND w.scan_mode=$5) AND NOT EXISTS (SELECT 1 FROM site_workspace_status st WHERE st.brain=$1 AND st.suspended)",
      [brain, lease.page, lease.run, lease.key, lease.mode],
    );
    if (!active.rowCount) return;
    if (!page) {
      await db.query(
        "UPDATE website_pages SET status='failed',error=$3,lease=NULL,lease_until=NULL WHERE brain=$1 AND id=$2",
        [brain, lease.page, reason],
      );
      return;
    }
    if (lease.saved && lease.source) {
      for (const c of page.candidates)
        await observe(db, brain, lease.page, lease.source, c);
      await db.query(
        "UPDATE website_pages SET extracted=true,observed_by=\x27UPBI\x27,lease=NULL,lease_until=NULL,parsed_public=NULL WHERE brain=$1 AND id=$2",
        [brain, lease.page],
      );
      return;
    }
    await persistPage(
      db,
      brain,
      lease,
      page,
      "UPBI",
      lease.mode === "upbi" || lease.kind === "sitemap",
    );
  });
}
export async function persistPage(
  db: Db,
  brain: string,
  lease: { page: string; run: string; root: string },
  page: WebsitePage,
  observer: string,
  extract: boolean,
) {
  const src = await evidence(db, brain, page.title, page.excerpt);
  await db.query(
    "UPDATE website_pages SET status='read',evidence_id=$3,title=$4,observed_by=$5,extracted=$6,parsed_public=$7,error=NULL,lease=NULL,lease_until=NULL WHERE brain=$1 AND id=$2",
    [
      brain,
      lease.page,
      src,
      page.title,
      observer,
      extract,
      extract ? null : page,
    ],
  );
  for (const c of extract ? page.candidates : []) {
    const proof =
      c.excerpt === page.excerpt
        ? src
        : await evidence(db, brain, page.title, c.excerpt);
    await observe(db, brain, lease.page, proof, c);
  }
  await queueLinks(db, brain, lease.run, lease.page, lease.root, page.links);
}
