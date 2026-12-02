import type { GraphEdge, GraphNode } from "./graph";
import type { DemoField } from "./demo-schema";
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
const polar = (radius: number, angle: number) => ({
  x: radius * Math.cos(angle),
  y: radius * Math.sin(angle),
});

export function demoGraph(
  name: string,
  branches: Branch[],
  selected: string,
  company = origin,
) {
  const focus = branches.find(
    (branch) =>
      selected.startsWith(branch.id) ||
      branch.collections.some((group) =>
        group.cards.some((card) => card.fields.some((f) => f.id === selected)),
      ),
  );
  const nodes: GraphNode[] = [
    { id: company, label: name, x: 0, y: 0, kind: "company" },
  ];
  const edges: GraphEdge[] = [];
  const append = (
    id: string,
    label: string,
    kind: string,
    radius: number,
    angle: number,
    from: string,
    relation: string,
    hint = label,
  ) => {
    nodes.push({ id, label, kind, ...polar(radius, angle), hint });
    edges.push({ from, to: id, relation });
  };
  const visible = focus ? [focus] : branches;
  visible.forEach((branch, index) => {
    const step = (Math.PI * 2) / Math.max(visible.length, 1);
    const angle = -Math.PI / 2 + index * step;
    append(
      branch.id,
      branch.name,
      "attribute",
      focus ? 106 : 315,
      angle,
      company,
      "Function",
    );
    branch.collections.forEach((group, groupIndex) => {
      const spread = focus ? Math.PI * 1.65 : Math.min(step * 0.73, 0.38);
      const groupAngle =
        angle +
        ((groupIndex - (branch.collections.length - 1) / 2) * spread) /
          branch.collections.length;
      append(
        group.id,
        focus ? group.name : "",
        "rule",
        focus ? 240 : 405,
        groupAngle,
        branch.id,
        "Collection",
        group.name,
      );
      group.cards.forEach((card, cardIndex) => {
        const cardAngle =
          groupAngle +
          (cardIndex - (group.cards.length - 1) / 2) * (focus ? 0.35 : 0.045);
        append(
          card.id,
          focus ? card.name : "",
          "offer",
          focus ? 388 : 458 + (cardIndex % 2) * 26,
          cardAngle,
          group.id,
          "Card",
          card.name,
        );
        if (
          selected === card.id ||
          card.fields.some((f) => f.id === selected)
        ) {
          card.fields.forEach((field, offset) => {
            const fieldAngle =
              cardAngle + (offset - (card.fields.length - 1) / 2) * 0.14;
            append(
              field.id,
              "",
              "field",
              504 + (offset % 2) * 38,
              fieldAngle,
              card.id,
              "Field",
              field.label,
            );
          });
        }
      });
    });
  });
  return { nodes, edges };
}
