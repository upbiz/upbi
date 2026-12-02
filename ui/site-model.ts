import type { WebsiteBrain, WebRecord } from "@/server/website/types";
import type { GraphEdge, GraphNode } from "./graph";
import sample from "@/docs/contract/examples/daybreak-support.json";
import { demoGraph, demoIndex } from "./demo-graph";
import { navigationFunction } from "./function-label";
export const recordTitle = (r: WebRecord) =>
  r.kind === "Company" || r.kind === "Offering" || r.kind === "Location"
    ? r.value || r.label
    : r.label;
const short = (s: string, max = 36) =>
  s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
export function companyIcon(brain: WebsiteBrain) {
  const site = brain.url && URL.parse(brain.url);
  if (!site || site.protocol !== "https:" || /\.example$/.test(site.hostname))
    return;
  const brand = brain.records.find(
    (record) =>
      record.approved &&
      /^(?:(?:company|brand) logo|website icon)$/i.test(record.label),
  );
  const logo = brand && URL.parse(brand.value, site);
  if (logo && logo.origin === site.origin && !logo.username && !logo.password)
    return logo.href;
  return new URL("/favicon.ico", site).href;
}
const observedRecordPaths: Record<string, readonly [string, string, string]> = {
  Company: ["Company profile", "Identity", "Company identity"],
  Location: ["Company profile", "Locations", "Operating locations"],
  Offering: ["Products, services and development", "Catalog", "Offerings"],
};

export function websiteIndex(brain: WebsiteBrain) {
  return demoIndex(
    brain.records
      .filter((record) => record.id !== brain.id)
      .map((record) => ({
        id: record.id,
        label: recordTitle(record),
        value: record.value,
        path:
          record.catalogPath ??
          record.navigationPath ??
          ([
            ...(Object.hasOwn(observedRecordPaths, record.kind)
              ? observedRecordPaths[record.kind]
              : ([
                  "Workspace records",
                  record.findings.some(
                    (finding) => finding.author === "Website",
                  )
                    ? "Website findings"
                    : "Other knowledge",
                  record.label,
                ] as const)),
            record.label,
          ] as const),
      })),
    true,
  );
}

const companyFunction = navigationFunction("Company profile").id;
export const websiteSourcesNode = companyFunction + "/Website sources";

export function websiteGraph(
  b: WebsiteBrain,
  selected = "",
  branches = websiteIndex(b),
) {
  const { nodes, edges } = demoGraph(
    b.name,
    branches,
    selected,
    b.id,
    b.sourceRelationships,
  );
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const records = new Map(b.records.map((record) => [record.id, record]));
  const cards = new Map<string, string>();
  for (const { collections } of branches) {
    for (const { cards: entries } of collections) {
      for (const card of entries) {
        for (const field of card.fields) cards.set(field.id, card.id);
        const node = byId.get(card.id);
        if (
          node &&
          card.fields.length === 1 &&
          !records.get(card.fields[0].id)?.catalogPath
        ) {
          // A standalone finding can open directly from its card.
          node.parentNode = card.fields[0].id;
          if (selected === node.parentNode) node.label = card.name;
        }
      }
    }
  }
  const citations = new Map<string, Set<string>>();
  for (const record of b.records) {
    const endpoint = byId.has(record.id) ? record.id : cards.get(record.id);
    if (!endpoint || !byId.has(endpoint)) continue;
    for (const finding of record.findings) {
      if (!finding.url || finding.author !== "Website") continue;
      const targets = citations.get(finding.url) ?? new Set<string>();
      targets.add(endpoint);
      citations.set(finding.url, targets);
    }
  }
  const allPages =
    !selected ||
    selected === b.id ||
    selected === companyFunction ||
    b.pages.some((page) => page.id === selected);
  const pages = b.pages.filter((page) => allPages || citations.has(page.url));
  if (!pages.length) return { nodes, edges };

  nodes.push({
    id: websiteSourcesNode,
    label: "Website sources",
    kind: "collection",
    family: "evidence",
  });
  edges.push({ from: companyFunction, to: websiteSourcesNode });
  const pageIds = new Set(pages.map((page) => page.id));
  for (const page of pages) {
    nodes.push({
      id: page.id,
      label: selected === page.id ? short(page.title) : "",
      title: page.title,
      kind: "evidence",
      family: "attribute",
    });
    edges.push({ from: websiteSourcesNode, to: page.id });
    if (page.parentId && pageIds.has(page.parentId))
      edges.push({
        from: page.parentId,
        to: page.id,
        relation: "Links to page",
        semantic: true,
      });
    for (const to of citations.get(page.url) ?? [])
      edges.push({
        from: page.id,
        to,
        relation: "Source for this record",
        semantic: true,
      });
  }
  return { nodes, edges };
}
const b = sample.business,
  o = sample.offerings[0],
  [market, kiosk] = sample.locations,
  [exclusion, minimum] = sample.rules,
  pickup = sample.entries[0];
export const exampleNodes: GraphNode[] = [
  { id: b.id, label: b.name, kind: "company" },
  { id: o.id, label: o.name, kind: "offer" },
  { id: market.id, label: market.name, kind: "place" },
  { id: kiosk.id, label: kiosk.name, kind: "place" },
  {
    id: minimum.id,
    label: "Order eligibility",
    kind: "rule",
    hint: "12 guests minimum at Market Kitchen",
  },
  {
    id: exclusion.id,
    label: "Kiosk exclusion",
    kind: "rule",
  },
  {
    id: pickup.id,
    label: "Pickup instruction",
    kind: "attribute",
    hint: pickup.body,
  },
];
export const exampleEdges: GraphEdge[] = [
  [b.id, o.id],
  [b.id, market.id],
  [b.id, kiosk.id],
  [o.id, minimum.id],
  [market.id, minimum.id],
  [o.id, exclusion.id],
  [kiosk.id, exclusion.id],
  ...pickup.about.map((id) => [id, pickup.id]),
].map(([from, to]) => ({ from, to }));
