import type { WebsiteBrain, WebRecord } from "@/server/website/types";
import type { GraphEdge, GraphNode } from "./graph";
import sample from "@/docs/contract/examples/daybreak-support.json";
import { demoGraph, demoIndex } from "./demo-graph";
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
  ICP: ["Marketing and sales", "Market profile", "Ideal customer profiles"],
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
          ([
            ...(observedRecordPaths[record.kind] ?? [
              "Workspace records",
              "Other knowledge",
              "Additional records",
            ]),
            record.label,
          ] as const),
      })),
  );
}

export function websiteGraph(
  b: WebsiteBrain,
  selected = "",
  branches = websiteIndex(b),
) {
  if (b.records.some((record) => record.catalogPath)) {
    return demoGraph(b.name, branches, selected, b.id, b.sourceRelationships);
  }
  const nodes: GraphNode[] = [
      {
        id: b.id,
        label: short(b.name),
        title: b.name,
        hint: b.name,
        kind: "company",
      },
    ],
    edges: GraphEdge[] = [];
  const pages = b.pages,
    records = b.records.filter((r) => r.id !== b.id);
  pages.forEach((p, i) => {
    const path = new URL(p.url),
      name =
        i === 0 && p.url === b.url
          ? path.hostname
          : path.pathname
              .split("/")
              .filter(Boolean)
              .pop()
              ?.replace(/[-_]/g, " ") || p.title;
    const node = {
      id: p.id,
      label: short(name),
      title: name,
      hint: p.title,
      kind: "evidence",
    };
    nodes.push(node);
    edges.push({
      from:
        p.parentId && pages.some((x) => x.id === p.parentId)
          ? p.parentId
          : b.id,
      to: p.id,
      relation: p.parentId ? "links to" : "website",
    });
  });
  records.forEach((r) => {
    const citations = pages.filter((p) =>
      r.findings.some((f) => f.url === p.url),
    );
    nodes.push({
      id: r.id,
      label: short(recordTitle(r)),
      title: recordTitle(r),
      hint: recordTitle(r),
      kind:
        r.id === b.questionId && !r.approved
          ? "rule"
          : r.kind === "Offering"
            ? "offer"
            : r.kind === "Location"
              ? "place"
              : "attribute",
    });
    edges.push({
      from: b.id,
      to: r.id,
      relation:
        r.kind === "Offering"
          ? "offers"
          : r.kind === "Location"
            ? "operates"
            : "about",
    });
    for (const p of citations)
      edges.push({
        from: p.id,
        to: r.id,
        relation: "Source for this record",
        semantic: true,
      });
  });
  const ids = new Set(nodes.map((node) => node.id));
  for (const link of b.sourceRelationships ?? []) {
    if (ids.has(link.from) && ids.has(link.to))
      edges.push({
        from: link.from,
        to: link.to,
        relation: link.label,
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
