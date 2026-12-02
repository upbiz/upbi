import type { GraphEdge, GraphNode } from "./graph";
import type { DemoDefinition, DemoField } from "./demo-schema";
import { arrangeGraph, graphSeed } from "./graph-layout";
type GraphField = Pick<DemoField, "id" | "label" | "path" | "value">;

export type Branch = {
  id: string;
  name: string;
  collections: {
    id: string;
    name: string;
    cards: {
      id: string;
      name: string;
      fields: GraphField[];
    }[];
  }[];
};

export function demoIndex<T extends GraphField>(fields: T[]) {
  const branches = new Map<string, Branch>();
  for (const field of fields) {
    const [fn, collection, card] = field.path;
    const id = "function:" + fn;
    let branch = branches.get(id);
    if (!branch) {
      branch = { id, name: fn, collections: [] };
      branches.set(id, branch);
    }
    let group = branch.collections.find((item) => item.name === collection);
    if (!group) {
      group = { id: id + "/" + collection, name: collection, cards: [] };
      branch.collections.push(group);
    }
    let entry = group.cards.find((item) => item.name === card);
    if (!entry) {
      entry = { id: group.id + "/" + card, name: card, fields: [] };
      group.cards.push(entry);
    }
    entry.fields.push(field);
  }
  return [...branches.values()];
}

const origin = "demo-company";
type Relationship = NonNullable<DemoDefinition["relationships"]>[number];

export function demoGraph(
  name: string,
  branches: Branch[],
  selected: string,
  company = origin,
  relationships: Relationship[] = [],
) {
  const byField = new Map(
    branches.flatMap((branch) =>
      branch.collections.flatMap((group) =>
        group.cards.flatMap((card) =>
          card.fields.map(
            (field) => [field.id, { branch, group, card }] as const,
          ),
        ),
      ),
    ),
  );
  const focus =
    byField.get(selected)?.branch ??
    branches.find(
      (branch) =>
        selected === branch.id || selected.startsWith(branch.id + "/"),
    );
  const focusedCard = focus?.collections
    .flatMap((group) => group.cards)
    .find(
      (card) =>
        selected === card.id ||
        card.fields.some((field) => field.id === selected),
    );
  const relatedCards = new Set<string>();
  if (focus) {
    for (const link of relationships) {
      const from = byField.get(link.from),
        to = byField.get(link.to);
      if (!from || !to) continue;
      if (focusedCard ? from.card === focusedCard : from.branch === focus)
        relatedCards.add(to.card.id);
      if (focusedCard ? to.card === focusedCard : to.branch === focus)
        relatedCards.add(from.card.id);
    }
  }
  const nodes: GraphNode[] = [
    { id: company, label: name, x: 0, y: 0, kind: "company" },
  ];
  const edges: GraphEdge[] = [];
  const placement = new Map(nodes.map((node) => [node.id, node]));
  const seed = (key: string) => graphSeed(name + "|" + key);
  const append = (
    id: string,
    title: string,
    kind: string,
    radius: number,
    angle: number,
    from: string,
    showLabel: boolean,
  ) => {
    const parent = placement.get(from)!;
    const node = {
      id,
      label: showLabel ? title : "",
      kind,
      hint: title,
      x: parent.x + radius * Math.cos(angle),
      y: parent.y + radius * Math.sin(angle),
    };
    nodes.push(node);
    placement.set(id, node);
    edges.push({ from, to: id });
  };
  const visible = focus
    ? [
        focus,
        ...branches.filter(
          (branch) =>
            branch !== focus &&
            branch.collections.some((group) =>
              group.cards.some((card) => relatedCards.has(card.id)),
            ),
        ),
      ]
    : branches;
  visible.forEach((branch, index) => {
    const step = (Math.PI * 2) / Math.max(visible.length, 1);
    const angle =
      index * step + (seed(branch.id + ":angle") - 0.5) * step * 0.9 + 0.25;
    append(
      branch.id,
      branch.name,
      "attribute",
      (focus ? 110 : 112) + seed(branch.id + ":distance") * (focus ? 65 : 225),
      angle,
      company,
      true,
    );
    const groups = branch.collections.filter(
      (group) =>
        !focus ||
        branch === focus ||
        group.cards.some((card) => relatedCards.has(card.id)),
    );
    groups.forEach((group, groupIndex) => {
      const spread = focus && branch === focus ? 5.4 : 2.6;
      const groupAngle =
        angle +
        ((groupIndex - (groups.length - 1) / 2) * spread) / groups.length +
        (seed(group.id + ":angle") - 0.5) * 0.7;
      append(
        group.id,
        group.name,
        "rule",
        82 + seed(group.id + ":distance") * 76,
        groupAngle,
        branch.id,
        Boolean(focus),
      );
      const cards = group.cards.filter(
        (card) => !focus || branch === focus || relatedCards.has(card.id),
      );
      cards.forEach((card, cardIndex) => {
        const cardAngle =
          groupAngle +
          (cardIndex - (cards.length - 1) / 2) * 1.14 +
          (seed(card.id + ":angle") - 0.5) * 1.35;
        append(
          card.id,
          card.name,
          "offer",
          58 + seed(card.id + ":distance") * 70,
          cardAngle,
          group.id,
          Boolean(focus),
        );
        if (card === focusedCard) {
          card.fields.forEach((field, offset) => {
            const fieldAngle =
              cardAngle +
              (offset - (card.fields.length - 1) / 2) * 0.61 +
              (seed(field.id + ":angle") - 0.5) * 0.4;
            append(
              field.id,
              field.label,
              "field",
              47 + seed(field.id + ":distance") * 49,
              fieldAngle,
              card.id,
              false,
            );
          });
        }
      });
    });
  });
  const seen = new Set<string>();
  for (const link of relationships) {
    const from = placement.has(link.from)
      ? link.from
      : byField.get(link.from)?.card.id;
    const to = placement.has(link.to) ? link.to : byField.get(link.to)?.card.id;
    if (
      !from ||
      !to ||
      from === to ||
      !placement.has(from) ||
      !placement.has(to)
    )
      continue;
    const pair = [from, to].sort().join("\0");
    if (seen.has(pair)) continue;
    seen.add(pair);
    edges.push({
      from,
      to,
      relation: link.label,
      semantic: true,
      revealWith: [link.from, link.to],
    });
  }
  return { nodes: arrangeGraph(nodes, edges), edges };
}

export function shownGraph(
  graph: ReturnType<typeof demoGraph>,
  branches: Branch[],
) {
  const ids = new Set([origin]);
  for (const branch of branches) {
    ids.add(branch.id);
    for (const group of branch.collections) {
      ids.add(group.id);
      for (const card of group.cards) {
        ids.add(card.id);
        for (const field of card.fields) ids.add(field.id);
      }
    }
  }
  return {
    nodes: graph.nodes.filter((node) => ids.has(node.id)),
    edges: graph.edges.filter(
      (edge) =>
        ids.has(edge.from) &&
        ids.has(edge.to) &&
        (!edge.revealWith || edge.revealWith.every((field) => ids.has(field))),
    ),
  };
}
