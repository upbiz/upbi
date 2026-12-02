import assert from "node:assert/strict";
import { test } from "node:test";
import type { GraphEdge, GraphNode } from "../ui/graph";
import { arrangeGraph, clearance } from "../ui/graph-layout";

test("even identically seeded nodes have clearance in a large graph", () => {
  const nodes: GraphNode[] = Array.from({ length: 402 }, (_, i) => ({
    id: String(i),
    label: i % 3 ? "" : String(i),
    x: 0,
    y: 0,
    kind: i === 0 ? "company" : i % 3 ? "field" : "attribute",
  }));
  const settled = arrangeGraph(
    nodes,
    nodes.slice(1).map((node) => ({ from: "0", to: node.id })),
  );
  assert.deepEqual(settled[0], nodes[0]);
  settled.forEach((a, i) =>
    settled.slice(i + 1).forEach((b) => {
      assert.ok(
        Math.hypot(a.x - b.x, a.y - b.y) >= clearance(a) + clearance(b),
        `${a.id} and ${b.id} overlap`,
      );
    }),
  );
});

test("a new relationship changes where existing nodes settle", () => {
  const nodes = [
    { id: "root", label: "Company", kind: "company", x: 0, y: 0 },
    { id: "place", label: "Location", kind: "place", x: -250, y: 0 },
    { id: "offer", label: "Offering", kind: "offer", x: 230, y: 60 },
  ];
  const edges: GraphEdge[] = [
    { from: "root", to: "place" },
    { from: "root", to: "offer" },
  ];
  const before = arrangeGraph(nodes, edges);
  const after = arrangeGraph(
    nodes,
    [...edges, { from: "place", to: "offer", semantic: true }],
    new Map(before.map((n) => [n.id, n])),
  );
  const gap = (items: GraphNode[]) =>
    Math.hypot(items[1].x - items[2].x, items[1].y - items[2].y);
  assert.ok(gap(after) < gap(before) * 0.8);
  assert.equal(gap(before), gap(arrangeGraph(nodes, edges)));
});
