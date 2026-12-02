import type { GraphEdge, GraphNode } from "./graph";
import type { DemoDefinition, DemoField } from "./demo-schema";
import { companyFunctions, navigationFunction } from "./function-label";
export type GraphField = Pick<DemoField, "id" | "label" | "path" | "value">;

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

export function demoIndex(fields: GraphField[], includeEmptyFunctions = false) {
  const branches = new Map<string, Branch & { order: number }>(
    includeEmptyFunctions
      ? companyFunctions.map((fn) => [fn.id, { ...fn, collections: [] }])
      : [],
  );
  for (const field of fields) {
    const [fn, collection, card] = field.path;
    const navigation = navigationFunction(fn);
    let branch = branches.get(navigation.id);
    if (!branch) {
      branch = { ...navigation, collections: [] };
      branches.set(branch.id, branch);
    }
    const collectionId = "function:" + fn + "/" + collection;
    let group = branch.collections.find((item) => item.id === collectionId);
    if (!group) {
      group = { id: collectionId, name: collection, cards: [] };
      branch.collections.push(group);
    }
    let entry = group.cards.find((item) => item.name === card);
    if (!entry) {
      entry = { id: group.id + "/" + card, name: card, fields: [] };
      group.cards.push(entry);
    }
    entry.fields.push(field);
  }
  return [...branches.values()].sort((a, b) => a.order - b.order);
}

export function branchContains(branch: Branch, selected: string) {
  return (
    selected === branch.id ||
    branch.collections.some(
      (group) => selected === group.id || selected.startsWith(group.id + "/"),
    )
  );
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
  const selectedField = byField.get(selected);
  const focus =
    selectedField?.branch ??
    branches.find((branch) => branchContains(branch, selected));
  const focusedGroup =
    selectedField?.group ??
    focus?.collections.find(
      (group) => selected === group.id || selected.startsWith(group.id + "/"),
    );
  const focusedCard =
    selectedField?.card ??
    focusedGroup?.cards.find((card) => selected === card.id);
  const inFocus = (match: {
    branch: Branch;
    group: Branch["collections"][number];
    card: { id: string };
  }) =>
    focusedCard
      ? match.card === focusedCard
      : focusedGroup
        ? match.group === focusedGroup
        : match.branch === focus;
  const relatedCards = new Set<string>();
  if (focus) {
    for (const link of relationships) {
      const from = byField.get(link.from),
        to = byField.get(link.to);
      if (!from || !to) continue;
      if (inFocus(from)) relatedCards.add(to.card.id);
      if (inFocus(to)) relatedCards.add(from.card.id);
    }
  }
  const nodes: GraphNode[] = [{ id: company, label: name, kind: "company" }];
  const edges: GraphEdge[] = [];
  const placement = new Map(nodes.map((node) => [node.id, node]));
  const append = (
    id: string,
    title: string,
    kind: string,
    from: string,
    showLabel: boolean,
  ) => {
    const node = {
      id,
      label: showLabel ? title : "",
      kind,
      hint: title,
    };
    nodes.push(node);
    placement.set(id, node);
    edges.push({ from, to: id });
  };
  branches.forEach((branch) => {
    append(branch.id, branch.name, "function", company, true);
    const groups = branch.collections.filter(
      (group) =>
        !focus ||
        (branch === focus && (!focusedGroup || group === focusedGroup)) ||
        group.cards.some((card) => relatedCards.has(card.id)),
    );
    groups.forEach((group) => {
      append(group.id, group.name, "collection", branch.id, Boolean(focus));
      const cards = group.cards.filter(
        (card) =>
          !focus ||
          inFocus({ branch, group, card }) ||
          relatedCards.has(card.id),
      );
      cards.forEach((card) => {
        append(card.id, card.name, "card", group.id, Boolean(focus));
        if (card === focusedCard) {
          card.fields.forEach((field) => {
            append(field.id, field.label, "field", card.id, false);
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
  return { nodes, edges };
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
