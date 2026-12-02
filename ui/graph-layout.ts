import type { GraphEdge, GraphNode } from "./graph";

export function nodeDiameter(kind: string) {
  switch (kind) {
    case "company":
      return 108;
    case "function":
      return 47;
    case "field":
      return 9;
    case "card":
      return 14;
    default:
      return 20;
  }
}

export function clearance(node: GraphNode) {
  if (node.kind === "function") return 51;
  return nodeDiameter(node.kind) / 2 + (node.kind === "field" ? 5 : 9);
}

// Keep structural depth and sibling order. Each function owns an equal sector
// so its descendants stay on the same side of the hub when a branch opens.
export function arrangeGraph(nodes: GraphNode[], edges: GraphEdge[]) {
  const root = nodes.find((node) => node.kind === "company") ?? nodes[0];
  if (!root) return [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map<string, GraphNode[]>();
  for (const edge of edges) {
    const child = byId.get(edge.to);
    if (edge.semantic || !child || !byId.has(edge.from)) continue;
    const group = children.get(edge.from) ?? [];
    group.push(child);
    children.set(edge.from, group);
  }

  const levels: GraphNode[][] = [[root]];
  const placed = new Set([root.id]);
  const families = new Map<string, string>();
  const queue = [{ node: root, depth: 0 }];
  const add = (node: GraphNode, depth: number, family = node.id) => {
    if (placed.has(node.id)) return;
    placed.add(node.id);
    families.set(node.id, family);
    (levels[depth] ??= []).push(node);
    queue.push({ node, depth });
  };
  let cursor = 0;
  function visit() {
    while (cursor < queue.length) {
      const { node, depth } = queue[cursor++];
      for (const child of children.get(node.id) ?? [])
        add(child, depth + 1, families.get(node.id));
    }
  }
  visit();
  for (const node of nodes) {
    add(node, 1);
    visit();
  }

  const fullTurn = 2 * Math.PI;
  const innerRing = levels[1] ?? [];
  const sectors = innerRing.every((node) => node.kind === "function")
    ? innerRing.map((node) => node.id)
    : [];
  let outerRadius = 0;
  let previousClearance = clearance(root);
  const positions = new Map([[root.id, { x: 0, y: 0 }]]);
  for (const [index, level] of levels.slice(1).entries()) {
    const space = Math.max(...level.map(clearance));
    let radius =
      outerRadius + previousClearance + space + (index === 0 ? 39 : 20);
    if (index === 0 && sectors.length > 1) {
      radius = Math.max(
        radius,
        (space + 1) / Math.sin(Math.PI / sectors.length) + 1,
      );
    }
    const groups =
      index > 0 && sectors.length
        ? sectors.map((sector) =>
            level.filter((node) => families.get(node.id) === sector),
          )
        : [level];
    const arc = fullTurn / groups.length;
    const widest = Math.max(...groups.map((group) => group.length));
    const rows: { radius: number; capacity: number }[] = [];
    let capacity = 0;
    while (capacity < widest) {
      const pitch = 2 * Math.asin(Math.min(1, (space + 1) / radius));
      const seats = Math.floor(arc / pitch);
      if (seats > 0) {
        rows.push({ radius, capacity: seats });
        capacity += seats;
      }
      radius += 2 * space + 8;
    }
    for (const [sector, group] of groups.entries()) {
      const center = sector * arc - Math.PI / 2;
      let remaining = group.length;
      const slots: { turn: number; radius: number }[] = [];
      for (const [rowIndex, row] of rows.entries()) {
        const count = Math.min(
          row.capacity,
          Math.ceil(remaining / (rows.length - rowIndex)),
        );
        if (!count) break;
        remaining -= count;
        const step = arc / count;
        const slack = Math.max(
          0,
          step - 2 * Math.asin((space + 1) / row.radius),
        );
        const stagger = (rowIndex % 2 ? 1 : -1) * Math.min(slack / 2, step / 5);
        for (let seat = 0; seat < count; seat++) {
          slots.push({
            turn: (seat - (count - 1) / 2) * step + stagger,
            radius: row.radius,
          });
        }
      }
      slots.sort((a, b) => a.turn - b.turn);
      group.forEach((node, i) => {
        const slot = slots[i];
        // Align the first-level functions with the centers of their sectors.
        const angle =
          index === 0 && sectors.length
            ? (i * fullTurn) / sectors.length - Math.PI / 2
            : center + slot.turn;
        positions.set(node.id, {
          x: slot.radius * Math.cos(angle),
          y: slot.radius * Math.sin(angle),
        });
      });
    }
    outerRadius = rows.at(-1)!.radius;
    previousClearance = space;
  }
  return nodes.map((node) => ({ ...node, ...positions.get(node.id)! }));
}
