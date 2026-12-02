import type { Db } from "./db";
import { bad, forbidden, unavailable, HttpError } from "./common";
import { type Principal, needs } from "./items";
import { webUrl } from "./website/fetch";
import { siteKey, compact, type WebsitePage } from "./website/extract";
import { queuePage, persistPage, observe } from "./website/store";
import { lockBrain } from "./db";

export async function scanStatus(db: Db, p: Principal) {
  needs(p, "brain:read");
  const w = (
    await db.query(
      "SELECT start_url,scan_mode,run_id FROM website_brains WHERE brain=$1",
      [p.brain],
    )
  ).rows[0];
  if (!w) throw unavailable();
  const counts = (
    await db.query(
      "SELECT status,extracted,count(*)::int AS count FROM website_pages WHERE brain=$1 AND run_id=$2 GROUP BY status,extracted",
      [p.brain, w.run_id],
    )
  ).rows;
  return {
    brain: p.brain,
    job: w.run_id,
    url: w.start_url,
    mode: w.scan_mode,
    counts,
  };
}
export async function queueLinks(
  db: Db,
  brain: string,
  run: string,
  parent: string,
  root: string,
  links: { url: string; label: string; kind?: "page" | "sitemap" }[],
) {
  if (
    !links.length ||
    !(
      await db.query(
        "SELECT 1 FROM website_brains WHERE brain=$1 AND run_id=$2 AND scan_scope='site'",
        [brain, run],
      )
    ).rowCount
  )
    return;
  const home = siteKey(new URL(root)),
    approved = new Set(
      (
        await db.query(
          "SELECT host FROM scan_hosts WHERE brain=$1 AND approved",
          [brain],
        )
      ).rows.map((r) => r.host),
    );
  let position = Number(
    (
      await db.query(
        "SELECT coalesce(max(position),0) AS n FROM website_pages WHERE brain=$1",
        [brain],
      )
    ).rows[0].n,
  );
  for (const link of links) {
    let u: URL;
    try {
      u = webUrl(link.url);
    } catch {
      continue;
    }
    const host = siteKey(u);
    if (host !== home && !approved.has(host)) {
      if (host.endsWith("." + home)) {
        await db.query(
          "INSERT INTO scan_hosts(brain,host) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [brain, host],
        );
        await db.query(
          "INSERT INTO scan_discoveries(brain,host,url,kind) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [brain, host, u.href, link.kind ?? "page"],
        );
      }
      continue;
    }
    await queuePage(
      db,
      brain,
      run,
      u.href,
      compact(link.label, 150) || u.pathname,
      ++position,
      parent,
      link.kind,
    );
  }
}
export async function nextAssistantPage(db: Db, p: Principal) {
  needs(p, "scan:write");
  await lockBrain(db, p.brain);
  const info = await scanStatus(db, p);
  if (info.mode === "upbi")
    throw new HttpError(409, "different_mode", "UPBI is running this scan.");
  const row = (
    await db.query(
      `SELECT p.id,p.url,p.title,p.status,p.document_kind AS kind,s.excerpt FROM website_pages p LEFT JOIN sources s ON p.evidence_id=s.id AND s.brain=p.brain AND s.active
    WHERE p.brain=$1 AND p.run_id=$2 AND ((p.status='queued' AND $3='assistant') OR (p.status='read' AND NOT extracted AND $3 IN ('shared','assistant')))
    ORDER BY p.position,p.id LIMIT 1`,
      [p.brain, info.job, info.mode],
    )
  ).rows[0];
  return { job: info.job, mode: info.mode, page: row ?? null };
}
export async function submitPage(db: Db, p: Principal, args: any) {
  needs(p, "scan:write");
  await lockBrain(db, p.brain);
  const info = await scanStatus(db, p);
  if (info.job !== args.job || info.mode === "upbi")
    throw new HttpError(409, "stale_job", "Resume the current scan.");
  const page = (
    await db.query(
      "SELECT * FROM website_pages WHERE brain=$1 AND id=$2 AND run_id=$3 FOR UPDATE",
      [p.brain, args.pageId, info.job],
    )
  ).rows[0];
  if (!page) throw unavailable();
  if (page.status === "read" && page.extracted)
    return { id: page.id, alreadyRead: true };
  if (
    (info.mode === "shared" && page.status !== "read") ||
    (info.mode === "assistant" &&
      !(
        page.status === "queued" ||
        (page.status === "read" && !page.extracted)
      ))
  )
    throw forbidden();
  if (args.blocked === true) {
    await db.query(
      "UPDATE website_pages SET status='failed',error=$3,observed_by=$4 WHERE brain=$1 AND id=$2",
      [
        p.brain,
        page.id,
        compact(args.reason, 220) || "Assistant could not read this page.",
        p.grant?.clientId ?? "owner",
      ],
    );
    return { id: page.id, status: "failed" };
  }
  if (
    typeof args.excerpt !== "string" ||
    !args.excerpt.trim() ||
    !Array.isArray(args.links) ||
    args.links.length > 3000 ||
    !Array.isArray(args.facts) ||
    args.facts.length > 128
  )
    throw bad();
  const facts: WebsitePage["candidates"] = [];
  for (const f of args.facts) {
    if (
      !f ||
      !["Fact", "Offering", "Location", "Company"].includes(f.kind) ||
      typeof f.key !== "string" ||
      !/^[\w:-]{1,160}$/.test(f.key) ||
      !compact(f.label) ||
      !compact(f.value) ||
      !compact(f.excerpt)
    )
      throw bad();
    const key =
      f.key === "company" && f.kind === "Company"
        ? "company"
        : f.key === "contact" && f.kind === "Fact"
          ? "contact"
          : "assistant:" + f.kind + ":" + f.key;
    facts.push({
      key,
      kind: f.kind,
      label: compact(f.label, 150),
      value: compact(f.value, 560),
      excerpt: compact(f.excerpt, 1100),
    });
  }
  if (page.status === "read" && !page.extracted) {
    const source = (
      await db.query(
        "SELECT id,excerpt FROM sources WHERE brain=$1 AND id=$2 AND active",
        [p.brain, page.evidence_id],
      )
    ).rows[0];
    if (!source || facts.some((f) => !source.excerpt.includes(f.excerpt)))
      throw new HttpError(
        400,
        "citation_mismatch",
        "Quote the saved public evidence exactly.",
      );
    for (const f of facts) await observe(db, p.brain, page.id, source.id, f);
    await db.query(
      "UPDATE website_pages SET extracted=true,parsed_public=NULL,observed_by=$3 WHERE brain=$1 AND id=$2",
      [p.brain, page.id, p.grant?.clientId ?? "owner"],
    );
    return { id: page.id, status: "read" };
  }
  const links = args.links.map((u: unknown) => {
    if (typeof u !== "string") throw bad();
    return { url: u, label: u };
  });
  await persistPage(
    db,
    p.brain,
    { page: page.id, run: info.job, root: info.url },
    {
      url: page.url,
      title: compact(args.title, 150) || page.title,
      excerpt: compact(args.excerpt, 2200),
      links,
      candidates: facts,
    },
    p.grant?.clientId ?? "owner",
    true,
  );
  return { id: page.id, status: "read" };
}
