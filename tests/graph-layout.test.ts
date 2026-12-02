import assert from "node:assert/strict";
import { test } from "node:test";
import catalog from "../docs/contract/company-catalog.json";
import type { GraphEdge, GraphNode } from "../ui/graph";
import { arrangeGraph, clearance } from "../ui/graph-layout";
import { demoGraph, demoIndex } from "../ui/demo-graph";

function verifyClearance(nodes: ReturnType<typeof arrangeGraph>) {
  nodes.forEach((a, i) =>
    nodes.slice(i + 1).forEach((b) => {
      assert.ok(
        Math.hypot(a.x - b.x, a.y - b.y) + 1e-8 >= clearance(a) + clearance(b),
        `${a.id} and ${b.id} overlap`,
      );
    }),
  );
}

test("a broad level fits 401 nodes into compact rows with clearance", () => {
  const nodes: GraphNode[] = Array.from({ length: 402 }, (_, i) => ({
    id: String(i),
    label: i % 3 ? "" : String(i),
    kind: i === 0 ? "company" : i % 3 ? "field" : "attribute",
  }));
  const settled = arrangeGraph(
    nodes,
    nodes.slice(1).map((node) => ({ from: "0", to: node.id })),
  );
  assert.deepEqual(settled[0], { ...nodes[0], x: 0, y: 0 });
  verifyClearance(settled);
  const radii = new Set(
    settled.slice(1).map(({ x, y }) => Math.round(Math.hypot(x, y))),
  );
  assert.ok(radii.size > 1);
  assert.ok(Math.max(...radii) < 600);
});

test("function nodes are equally spaced, and cross-links preserve symmetry", () => {
  const nodes = [
    { id: "root", label: "Company", kind: "company" },
    ...["Growth", "Company", "Operations", "Finance"].map((label) => ({
      id: label,
      label,
      kind: "function",
    })),
  ];
  const edges: GraphEdge[] = nodes
    .slice(1)
    .map(({ id }) => ({ from: "root", to: id }));
  const before = arrangeGraph(nodes, edges);
  assert.deepEqual(
    arrangeGraph(nodes, [
      ...edges,
      { from: "Growth", to: "Operations", semantic: true },
    ]),
    before,
  );
  const [, a, b, c, d] = before;
  const chord = Math.hypot(a.x - b.x, a.y - b.y);
  for (const [from, to] of [
    [b, c],
    [c, d],
    [d, a],
  ])
    assert.ok(
      Math.abs(Math.hypot(from.x - to.x, from.y - to.y) - chord) < 1e-8,
    );
});

test("the full catalog rolls up into eight functions while preserving collections, cards, and fields", () => {
  const branches = demoIndex(
    catalog.fields.map((field) => ({
      id: field.id,
      label: field.label,
      path: [
        field.path[0],
        field.path[1],
        field.path[2],
        field.path[3],
      ] as const,
      value: "",
    })),
  );
  assert.deepEqual(
    branches.map(({ name }) => name),
    [
      "Company",
      "Product",
      "Growth",
      "Customers",
      "Operations",
      "People",
      "Technology",
      "Finance",
    ],
  );
  const allFields = branches.flatMap((b) =>
    b.collections.flatMap((g) => g.cards.flatMap((c) => c.fields)),
  );
  assert.deepEqual(
    allFields.map(({ id }) => id).sort(),
    catalog.fields.map(({ id }) => id).sort(),
  );
  const operations = branches.find(({ name }) => name === "Operations")!;
  const equipment = operations.collections.find(
    ({ id }) => id === "function:Facilities and assets/Equipment register",
  )!;
  const card = equipment.cards[0];
  const field = card.fields[0];
  const overview = demoGraph("Company", branches, "");
  const overviewLayout = arrangeGraph(overview.nodes, overview.edges);
  verifyClearance(overviewLayout);
  for (const selected of [operations.id, equipment.id, card.id, field.id]) {
    const focused = demoGraph("Company", branches, selected);
    assert.ok(
      focused.edges.some(
        ({ from, to }) => from === operations.id && to === equipment.id,
      ),
    );
    if (selected === card.id || selected === field.id)
      assert.ok(
        focused.edges.some(
          ({ from, to }) => from === card.id && to === field.id,
        ),
      );
    const layout = arrangeGraph(focused.nodes, focused.edges);
    assert.deepEqual(
      layout.filter(({ kind }) => kind === "function"),
      overviewLayout.filter(({ kind }) => kind === "function"),
    );
    verifyClearance(layout);
  }
});
