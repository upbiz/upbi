import assert from "node:assert/strict";
import { test } from "node:test";
import catalog from "../docs/contract/company-catalog.json";
import type { GraphEdge, GraphNode } from "../ui/graph";
import { arrangeGraph, clearance } from "../ui/graph-layout";
import { demoGraph, demoIndex } from "../ui/demo-graph";
import {
  websiteGraph,
  websiteIndex,
  websiteSourcesNode,
} from "../ui/site-model";
import { findingNavigation } from "../server/website/navigation";
import type { WebRecord, WebsiteBrain } from "../server/website/types";

const functions = [
  "Company",
  "Product",
  "Growth",
  "Customers",
  "Operations",
  "People",
  "Technology",
  "Finance",
];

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
    functions,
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

const manualBrain: WebsiteBrain = {
  id: "manual",
  name: "Manual brain",
  site: null,
  url: null,
  role: "owner",
  claimed: true,
  run: "run",
  scanMode: "upbi",
  pages: [],
  records: [],
  questionId: "",
  deferred: false,
  companies: [],
  grants: [],
};

test("an empty manual brain has a symmetric ring of all eight functions", () => {
  const graph = websiteGraph(manualBrain, manualBrain.id);
  assert.deepEqual(
    graph.nodes
      .filter(({ kind }) => kind === "function")
      .map(({ label }) => label),
    functions,
  );
  assert.equal(graph.edges.length, functions.length);
  assert.ok(graph.edges.every(({ from }) => from === manualBrain.id));
  verifyClearance(arrangeGraph(graph.nodes, graph.edges));
});

test("an existing brain keeps page evidence and connector relationships within the company graph", () => {
  const page = {
    id: "website-page",
    url: "https://company.example/contact",
    title: "Contact",
    parentId: null,
    status: "read",
    error: null,
    excerpt: "We answer by phone.",
  } as const;
  const records: WebRecord[] = [
    {
      id: "contact",
      kind: "Fact",
      label: "Customer contact",
      navigationPath: findingNavigation("contact", "Fact", "Customer contact"),
      value: "We answer by phone.",
      approved: true,
      revision: 2,
      findings: [
        {
          id: "site-finding",
          value: "We answer by phone.",
          status: "accepted",
          url: page.url,
          source: page.title,
          excerpt: page.excerpt,
          author: "Website",
          at: "2026-12-01T06:00:00Z",
        },
      ],
    },
    {
      id: "deal",
      kind: "Fact",
      label: "Chamber deal",
      navigationPath: findingNavigation(
        "source:hubspot:portal:outcome:3",
        "Fact",
        "Chamber deal",
      ),
      value: "Closed lost",
      approved: false,
      revision: 1,
      findings: [
        {
          id: "hubspot-finding",
          value: "Closed lost",
          status: "pending",
          url: "https://app.hubspot.com/contacts/1234/record/0-3/3",
          source: "HubSpot · Chamber deal",
          excerpt: "Closed lost",
          author: "You",
          at: "2026-12-01T06:00:00Z",
        },
      ],
    },
    {
      id: "icp",
      kind: "ICP",
      label: "Chambers",
      navigationPath: findingNavigation(
        "source:hubspot:portal:segment:8",
        "ICP",
        "Chambers",
      ),
      value: "Chambers",
      approved: true,
      revision: 2,
      findings: [],
    },
  ];
  const brain = {
    ...manualBrain,
    pages: [page],
    records,
    sourceRelationships: [
      { from: "deal", to: "icp", label: "Outcome evidence for ICP" },
    ],
  };
  const branches = websiteIndex(brain);
  assert.deepEqual(
    branches.map(({ name }) => name),
    functions,
  );
  assert.deepEqual(
    branches
      .find(({ name }) => name === "Growth")
      ?.collections.map(({ name }) => name),
    ["Deal outcomes", "Market profile"],
  );
  assert.equal(
    branches.find(({ name }) => name === "Customers")?.collections[0].name,
    "Support channels",
  );

  const overview = websiteGraph(brain, brain.id);
  const contactCard = overview.nodes.find(
    (node) => node.parentNode === "contact",
  );
  assert.equal(contactCard?.hint, "Contact route");
  assert.ok(
    overview.edges.some(
      (edge) => edge.from === websiteSourcesNode && edge.to === page.id,
    ),
  );
  assert.ok(
    overview.edges.some(
      (edge) =>
        edge.from === page.id && edge.to === contactCard?.id && edge.semantic,
    ),
  );
  assert.ok(
    overview.edges.some((edge) => edge.relation === "Outcome evidence for ICP"),
  );
  verifyClearance(arrangeGraph(overview.nodes, overview.edges));
  const focused = websiteGraph(brain, "contact");
  assert.ok(
    focused.edges.some(
      (edge) => edge.from === page.id && edge.to === "contact" && edge.semantic,
    ),
  );
  assert.equal(
    focused.nodes.filter(({ kind }) => kind === "function").length,
    8,
  );
});
