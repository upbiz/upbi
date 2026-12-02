import type { GraphEdge, GraphNode } from "./graph";

type Position = Pick<GraphNode, "x" | "y">;
export function nodeDiameter(kind: string) {
  return kind === "field"
    ? 10
    : kind === "company"
      ? 38
      : kind === "evidence"
        ? 17
        : kind === "rule"
          ? 21
          : 19;
}
export function clearance(node: GraphNode) {
  if (node.kind === "company") return 57;
  if (node.label) return 43;
  return node.kind === "field" ? 17 : 23;
}

// Stable initial variation keeps the graph from resetting into a different
// arrangement every time new evidence is revealed.
export function graphSeed(key: string) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++)
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return (hash >>> 0) / 4294967296;
}

export function arrangeGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  previous = new Map<string, Position>(),
) {
  if (nodes.length < 2) return nodes;
  const points = nodes.map(({ id, x, y }) => ({
    x: previous.get(id)?.x ?? x,
    y: previous.get(id)?.y ?? y,
    anchorX: x,
    anchorY: y,
    dx: 0,
    dy: 0,
  }));
  const radii = nodes.map(clearance);
  const indices = new Map(nodes.map(({ id }, i) => [id, i]));
  const springs = edges.flatMap((edge) => {
    const from = indices.get(edge.from),
      to = indices.get(edge.to);
    if (from === undefined || to === undefined) return [];
    const length = edge.semantic
      ? 137
      : nodes[from].kind === "company"
        ? 220
        : nodes[to].kind === "field"
          ? 79
          : 125;
    return [{ from, to, length, strength: edge.semantic ? 0.049 : 0.075 }];
  });
  const steps = nodes.length > 280 ? 12 : 52;
  for (let step = 0; step < steps; step++) {
    for (const p of points) {
      p.dx = 0.017 * (p.anchorX - p.x);
      p.dy = 0.017 * (p.anchorY - p.y);
    }
    if (nodes.length <= 280) {
      for (let i = 0; i < points.length; i++) {
        const a = points[i];
        for (let j = i + 1; j < points.length; j++) {
          const b = points[j];
          const x = b.x - a.x,
            y = b.y - a.y;
          const distance = Math.hypot(x, y);
          const separation = radii[i] + radii[j];
          if (distance < 0.001 || distance > separation * 2.8) continue;
          const push = Math.max(0, separation * 1.45 - distance) * 0.16;
          a.dx -= (x / distance) * push;
          a.dy -= (y / distance) * push;
          b.dx += (x / distance) * push;
          b.dy += (y / distance) * push;
        }
      }
    }
    for (const spring of springs) {
      const a = points[spring.from],
        b = points[spring.to];
      const x = b.x - a.x,
        y = b.y - a.y;
      const d = Math.max(1, Math.hypot(x, y));
      const pull = ((d - spring.length) * spring.strength) / d;
      a.dx += x * pull;
      a.dy += y * pull;
      b.dx -= x * pull;
      b.dy -= y * pull;
    }
    const pace = 0.44 + 0.56 * (1 - step / steps);
    for (const p of points.slice(1)) {
      p.x += pace * Math.max(-32, Math.min(32, p.dx));
      p.y += pace * Math.max(-32, Math.min(32, p.dy));
    }
  }
  // Enforce separation after the forces settle. A grid limits collision checks
  // to nearby nodes. Related hubs get their preferred positions first.
  const cell = 114;
  const grid = new Map<string, { x: number; y: number; radius: number }[]>();
  const order = points.map((_, i) => i).sort((a, b) => radii[b] - radii[a]);
  const settled = Array<Position>(points.length);
  function clear(x: number, y: number, radius: number) {
    const bucketX = Math.floor(x / cell),
      bucketY = Math.floor(y / cell);
    for (let column = bucketX - 1; column <= bucketX + 1; column++) {
      for (let row = bucketY - 1; row <= bucketY + 1; row++) {
        for (const other of grid.get(column + ":" + row) ?? []) {
          if (Math.hypot(x - other.x, y - other.y) < radius + other.radius)
            return false;
        }
      }
    }
    return true;
  }
  for (const i of order) {
    const point = points[i],
      radius = radii[i];
    let { x, y } = point;
    if (!clear(x, y, radius)) {
      const offset = graphSeed(nodes[i].id) * Math.PI * 2;
      let candidate = 1;
      do {
        const angle = offset + candidate * 2.399963229728653;
        const distance = 13 * Math.sqrt(candidate++);
        x = point.x + Math.cos(angle) * distance;
        y = point.y + Math.sin(angle) * distance;
      } while (!clear(x, y, radius));
    }
    const key = Math.floor(x / cell) + ":" + Math.floor(y / cell);
    const bucket = grid.get(key) ?? [];
    bucket.push({ x, y, radius });
    grid.set(key, bucket);
    settled[i] = { x, y };
  }
  return nodes.map((node, i) => ({ ...node, ...settled[i] }));
}
