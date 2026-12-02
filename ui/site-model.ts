import type { WebsiteBrain, WebRecord } from "@/server/website/types";
import type { GraphEdge, GraphNode } from "./graph";
import sample from "@/docs/contract/examples/daybreak-support.json";
import { demoGraph, demoIndex } from "./demo-graph";
import { graphSeed } from "./graph-layout";
export const recordTitle = (r: WebRecord) =>
  r.kind === "Company" || r.kind === "Offering" || r.kind === "Location"
    ? r.value || r.label
    : r.label;
const short = (s: string, max = 36) =>
  s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
export function websiteGraph(b: WebsiteBrain, selected = "") {
  if (b.records.some((record) => record.catalogPath)) {
    const fields = b.records
      .filter((record) => record.id !== b.id)
      .map((record) => ({
        id: record.id,
        label: record.label,
        value: record.value,
        path:
          record.catalogPath ??
          ([
            "Workspace records",
            "Other knowledge",
            "Additional records",
            record.label,
          ] as const),
      }));
    return demoGraph(
      b.name,
      demoIndex(fields),
      selected,
      b.id,
      b.sourceRelationships,
    );
  }
  const nodes: GraphNode[] = [
      {
        id: b.id,
        label: short(b.name),
        title: b.name,
        hint: b.name,
        x: 0,
        y: 0,
        kind: "company",
      },
    ],
    edges: GraphEdge[] = [];
  const pages = b.pages,
    records = b.records.filter((r) => r.id !== b.id);
  const byPage = new Map<string, GraphNode>();
  const offset = (key: string, distance: number) => {
    const angle = graphSeed(b.id + ":" + key) * Math.PI * 2;
    return { x: distance * Math.cos(angle), y: distance * Math.sin(angle) };
  };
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
    const parent = p.parentId ? byPage.get(p.parentId) : undefined;
    const delta =
      i === 0 ? { x: -175, y: 20 } : offset(p.id, parent ? 150 : 230);
    const node = {
      id: p.id,
      label: short(name),
      title: name,
      hint: p.title,
      x: (parent?.x ?? 0) + delta.x,
      y: (parent?.y ?? 0) + delta.y,
      kind: "evidence",
    };
    nodes.push(node);
    byPage.set(p.id, node);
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
    const source = citations[0] && byPage.get(citations[0].id);
    const point = offset(r.id, source ? 110 : 155 + graphSeed(r.id) * 100);
    nodes.push({
      id: r.id,
      label: short(recordTitle(r)),
      title: recordTitle(r),
      hint: recordTitle(r),
      x: (source?.x ?? 45) + point.x,
      y: (source?.y ?? 0) + point.y,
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
  { id: b.id, label: b.name, x: 0, y: 0, kind: "company" },
  { id: o.id, label: o.name, x: -185, y: 84, kind: "offer" },
  { id: market.id, label: market.name, x: 155, y: 85, kind: "place" },
  { id: kiosk.id, label: kiosk.name, x: -68, y: -148, kind: "place" },
  {
    id: minimum.id,
    label: "Order eligibility",
    x: 65,
    y: 215,
    kind: "rule",
    hint: "12 guests minimum at Market Kitchen",
  },
  {
    id: exclusion.id,
    label: "Kiosk exclusion",
    x: -235,
    y: -100,
    kind: "rule",
  },
  {
    id: pickup.id,
    label: "Pickup instruction",
    x: -115,
    y: 228,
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
