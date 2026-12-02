import type { GraphEdge, GraphNode } from "./graph";

// Stable initial variation keeps the graph from resetting into a different
// arrangement every time new evidence is revealed.
export function graphSeed(key: string) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++)
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return (hash >>> 0) / 4294967296;
}

export function arrangeGraph(nodes: GraphNode[], edges: GraphEdge[]) {
  if (nodes.length < 3 || nodes.length > 180) return nodes;
  const points = nodes.map(({ x, y }) => ({
    x,
    y,
    anchorX: x,
    anchorY: y,
    dx: 0,
    dy: 0,
  }));
  const indices = new Map(nodes.map(({ id }, i) => [id, i]));
  const springs = edges.flatMap((edge) => {
    const from = indices.get(edge.from),
      to = indices.get(edge.to);
    if (from === undefined || to === undefined) return [];
    return [
      {
        from,
        to,
        strength: edge.semantic ? 0.065 : 0.11,
        length: edge.semantic
          ? 108
          : nodes[from].kind === "company"
            ? 176
            : nodes[to].kind === "field"
              ? 59
              : 91,
      },
    ];
  });
  for (let step = 0; step < 64; step++) {
    for (const p of points) {
      p.dx = 0.028 * (p.anchorX - p.x);
      p.dy = 0.028 * (p.anchorY - p.y);
    }
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      for (let j = i + 1; j < points.length; j++) {
        const b = points[j];
        const x = b.x - a.x,
          y = b.y - a.y;
        const d = Math.max(1, Math.hypot(x, y));
        if (d >= 210) continue;
        const push = ((1 - d / 210) * 1300) / (d * Math.max(18, d));
        a.dx -= x * push;
        a.dy -= y * push;
        b.dx += x * push;
        b.dy += y * push;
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
    const pace = 0.28 + 0.72 * (1 - step / 64);
    // The company stays fixed while the surrounding records settle.
    for (const p of points.slice(1)) {
      p.x += pace * Math.max(-24, Math.min(24, p.dx));
      p.y += pace * Math.max(-24, Math.min(24, p.dy));
    }
  }
  return nodes.map((node, i) => ({ ...node, x: points[i].x, y: points[i].y }));
}
