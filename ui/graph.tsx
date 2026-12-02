"use client";
import { useEffect, useRef } from "react";
import cytoscape, { type Core } from "cytoscape";
import { arrangeGraph, nodeDiameter } from "./graph-layout";
import {
  MagnifyingGlassIcon,
  TargetIcon,
  PlusIcon,
  MinusIcon,
} from "@radix-ui/react-icons";
export type GraphNode = {
  id: string;
  label: string;
  x: number;
  y: number;
  kind: string;
  family?: string;
  parentNode?: string;
  hint?: string;
  title?: string;
};
export type GraphEdge = {
  from: string;
  to: string;
  label?: string;
  relation?: string;
  semantic?: boolean;
  revealWith?: [string, string];
};
export function Graph({
  nodes,
  edges,
  selected,
  onSelect,
  onFind,
  theme,
  dynamicLayout = false,
  label = "Company knowledge graph",
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selected: string;
  onSelect: (id: string) => void;
  onFind: () => void;
  theme: string;
  dynamicLayout?: boolean;
  label?: string;
}) {
  const host = useRef<HTMLDivElement>(null),
    tooltip = useRef<HTMLSpanElement>(null),
    graph = useRef<Core | null>(null),
    lastPositions = useRef(new Map<string, { x: number; y: number }>()),
    lastTopology = useRef(""),
    cb = useRef(onSelect),
    auto = useRef(true);
  cb.current = onSelect;
  function showLabels() {
    const cy = graph.current;
    if (!cy || !dynamicLayout) return;
    cy.batch(() => cy.nodes().removeClass("label-hidden"));
    const rank = (node: cytoscape.SingularElementArgument) =>
      node.data("kind") === "company"
        ? 10000
        : node.hasClass("focus")
          ? 1000
          : (node as cytoscape.NodeSingular).degree();
    const ordered = cy
      .nodes()
      .filter((n) => Boolean(n.data("label")))
      .toArray()
      .sort((a, b) => rank(b) - rank(a));
    const used: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const bodies = cy.nodes().map((n) => ({
      id: n.id(),
      box: n.renderedBoundingBox({
        includeLabels: false,
        includeOverlays: false,
      }),
    }));
    const intersects = (a: (typeof used)[number], b: (typeof used)[number]) =>
      a.x1 < b.x2 + 2 && a.x2 + 2 > b.x1 && a.y1 < b.y2 + 2 && a.y2 + 2 > b.y1;
    for (const node of ordered) {
      const rect = node.renderedBoundingBox({
        includeNodes: false,
        includeLabels: true,
        includeOverlays: false,
      });
      if (
        node.data("kind") !== "company" &&
        (used.some((label) => intersects(rect, label)) ||
          bodies.some(
            (body) => body.id !== node.id() && intersects(rect, body.box),
          ))
      )
        node.addClass("label-hidden");
      else used.push(rect);
    }
  }
  function fit(explicit = false) {
    const cy = graph.current;
    if (!cy || !cy.nodes().length) return;
    cy.resize();
    const narrow = cy.width() < 500;
    cy.fit(undefined, narrow ? 16 : 68);
    if (narrow && !explicit && cy.zoom() < 0.58) {
      cy.zoom(0.58);
      const anchor = cy.nodes(".focus").first();
      cy.center(anchor.length ? anchor : cy.nodes('[kind="company"]').first());
    }
    if (cy.zoom() > 1.22) {
      cy.zoom(1.22);
      cy.center();
    }
    cy.nodes().forEach((n) => {
      const base = n.data("kind") === "company" ? 16 : 12;
      n.style("font-size", Math.max(base, 9 / cy.zoom()));
    });
    showLabels();
  }
  useEffect(() => {
    if (!host.current) return;
    const css = getComputedStyle(host.current),
      color = (s: string) => css.getPropertyValue("--" + s).trim();
    const cy = cytoscape({
      container: host.current,
      elements: [],
      layout: { name: "preset" },
      minZoom: 0.16,
      maxZoom: 3,
      autoungrabify: true,
      boxSelectionEnabled: false,
      style: [
        {
          selector: "node",
          style: {
            width: "data(size)",
            height: "data(size)",
            "background-color": "data(color)",
            label: "data(label)",
            "font-family": "Inter, Arial, sans-serif",
            "font-size": 12,
            "font-weight": 600,
            color: color("ink"),
            "text-valign": "bottom",
            "text-halign": "center",
            "text-margin-y": 7,
            "text-wrap": "wrap",
            "text-max-width": "146px",
            "text-outline-color": color("canvas"),
            "text-outline-width": 3,
            "border-width": 1,
            "border-color": color("panel"),
          },
        },
        {
          selector: 'node[kind="company"]',
          style: {
            "border-width": 4,
            "border-color": color("greenbg"),
            "outline-width": 1,
            "outline-color": color("company"),
            "outline-offset": 1,
            "font-size": 16,
            "font-weight": 700,
          },
        },
        { selector: 'node[kind="field"]', style: { opacity: 0.77 } },
        { selector: ".label-hidden", style: { "text-opacity": 0 } },
        {
          selector: ".focus",
          style: {
            "outline-width": 2,
            "outline-color": color("select"),
            "outline-offset": 4,
          },
        },
        {
          selector: "edge",
          style: {
            width: 1.25,
            "line-color": color("edge"),
            "curve-style": "straight",
            events: "yes",
          },
        },
        {
          selector: 'edge[relation != ""].inspect',
          style: {
            label: "data(relation)",
            "font-family": "Arial",
            "font-size": 10,
            color: color("muted"),
            "text-background-color": color("canvas"),
            "text-background-opacity": 1,
            "text-background-padding": "3px",
          },
        },
        {
          selector: "edge[semantic = 1]",
          style: {
            "line-style": "dashed",
            "line-color": color("offer"),
            opacity: 0.68,
            "curve-style": "unbundled-bezier",
            "control-point-distances": 18,
            "control-point-weights": 0.5,
          },
        },
        {
          selector: 'edge[label != ""]',
          style: {
            label: "data(label)",
            "line-style": "dashed",
            "font-size": 9,
            "font-family": "Arial",
            "text-background-opacity": 1,
            "text-background-color": color("canvas"),
            "text-background-padding": "3px",
            color: color("muted"),
          },
        },
      ],
    });
    graph.current = cy;
    auto.current = true;
    const observer = new ResizeObserver(() => {
      cy.resize();
      if (auto.current) fit();
    });
    observer.observe(host.current);
    const hideTooltip = () => {
      if (tooltip.current) tooltip.current.hidden = true;
    };
    cy.on("dragpan scrollzoom pinchzoom", () => {
      auto.current = false;
      hideTooltip();
    });
    cy.on("zoom", () => requestAnimationFrame(showLabels));
    cy.on("tap", "node", (e) =>
      cb.current(e.target.data("parentNode") || e.target.id()),
    );
    cy.on("mouseover", "node", (e) => {
      e.target.connectedEdges().addClass("inspect");
      if (host.current) {
        host.current.style.cursor = "pointer";
        const title =
          e.target.data("title") ||
          e.target.data("label") ||
          e.target.data("tip");
        const tip = tooltip.current;
        if (title && tip) {
          const { x, y } = e.target.renderedPosition();
          tip.textContent = title;
          tip.hidden = false;
          tip.style.left =
            Math.max(
              4,
              Math.min(x + 12, host.current.clientWidth - tip.offsetWidth - 4),
            ) + "px";
          tip.style.top =
            (y > tip.offsetHeight + 10 ? y - tip.offsetHeight - 7 : y + 12) +
            "px";
        }
      }
    });
    cy.on("mouseover", "edge", (e) => e.target.addClass("inspect"));
    cy.on("mouseout", "node,edge", () => {
      cy.edges().removeClass("inspect");
      if (host.current) {
        host.current.style.cursor = "grab";
      }
      hideTooltip();
    });
    cy.on("tap", hideTooltip);
    return () => {
      observer.disconnect();
      cy.destroy();
      graph.current = null;
    };
  }, [theme]);
  useEffect(() => {
    const cy = graph.current;
    if (!cy || !host.current) return;
    if (tooltip.current) tooltip.current.hidden = true;
    const css = getComputedStyle(host.current),
      all = new Set<string>(),
      fresh: cytoscape.NodeSingular[] = [];
    const hadNodes = cy.nodes().length > 0;
    const topology = JSON.stringify([
      nodes.map(({ id, kind, label }) => [id, kind, Boolean(label)]),
      edges.map(({ from, to, semantic }) => [from, to, Boolean(semantic)]),
    ]);
    const positioned = !dynamicLayout
      ? nodes
      : topology === lastTopology.current
        ? nodes.map((node) => ({
            ...node,
            ...lastPositions.current.get(node.id),
          }))
        : arrangeGraph(nodes, edges, lastPositions.current);
    lastTopology.current = topology;
    lastPositions.current = new Map(
      positioned.map((n) => [n.id, { x: n.x, y: n.y }]),
    );
    const movements: {
      node: cytoscape.NodeSingular;
      previous: { x: number; y: number };
      next: { x: number; y: number };
    }[] = [];
    cy.batch(() => {
      for (const node of positioned) {
        const next = { x: dynamicLayout ? node.x * 1.3 : node.x, y: node.y };
        const color = css
          .getPropertyValue("--" + (node.family ?? node.kind))
          .trim();
        const data = {
          id: node.id,
          label: node.label,
          kind: node.kind,
          tip: node.hint,
          title: node.title,
          parentNode: node.parentNode,
          color,
          size: nodeDiameter(node.kind),
        };
        all.add(node.id);
        const n = cy.getElementById(node.id);
        if (n.length) {
          const previous = { ...n.position() };
          n.data(data);
          n.position(next);
          if (dynamicLayout && (previous.x !== next.x || previous.y !== next.y))
            movements.push({
              node: n as cytoscape.NodeSingular,
              previous,
              next,
            });
        } else
          fresh.push(
            cy.add({
              data,
              position: next,
            })[0] as cytoscape.NodeSingular,
          );
      }
      for (const e of edges) {
        const id = "edge-" + e.from + "-" + e.to;
        all.add(id);
        if (cy.getElementById(id).empty())
          cy.add({
            data: {
              id,
              source: e.from,
              target: e.to,
              label: e.label ?? "",
              relation: e.relation ?? e.label ?? "",
              semantic: e.semantic ? 1 : 0,
            },
          });
      }
      cy.elements()
        .filter((e) => !all.has(e.id()))
        .remove();
    });
    if (auto.current) fit();
    let labelTimer: ReturnType<typeof setTimeout> | undefined;
    if (hadNodes && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const { node, previous, next } of movements) {
        node.stop(true, false);
        node.position(previous);
        node.animate({ position: next }, { duration: 250 });
      }
      for (const n of fresh) {
        const end = { ...n.position() },
          parent = n.neighborhood().nodes().first();
        if (parent.length)
          n.position({
            x: end.x * 0.55 + parent.position("x") * 0.45,
            y: end.y * 0.55 + parent.position("y") * 0.45,
          });
        n.style("opacity", 0.15);
        n.animate(
          { position: end, style: { opacity: 1 } },
          {
            duration: 340,
            complete: () => {
              if (!n.removed()) n.removeStyle("opacity");
            },
          },
        );
      }
      labelTimer = setTimeout(showLabels, 350);
    }
    if (!auto.current) showLabels();
    return () => clearTimeout(labelTimer);
  }, [nodes, edges, theme, dynamicLayout]);
  useEffect(() => {
    const cy = graph.current;
    if (cy) {
      cy.nodes().removeClass("focus");
      cy.getElementById(selected).addClass("focus");
      showLabels();
    }
  }, [selected, nodes, theme]);
  const zoom = (m: number) => {
    const cy = graph.current;
    if (cy) {
      auto.current = false;
      cy.zoom({
        level: cy.zoom() * m,
        renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
      });
    }
  };
  return (
    <div className="graph-area">
      <div ref={host} className="graph-canvas" role="img" aria-label={label} />
      <span
        ref={tooltip}
        className="graph-node-tooltip"
        role="tooltip"
        hidden
      />
      <div className="graph-tools">
        <button onClick={onFind} aria-label="Find record" title="Find record">
          <MagnifyingGlassIcon />
        </button>
        <button
          onClick={() => {
            auto.current = true;
            fit(true);
          }}
          aria-label="Fit graph"
          title="Fit graph"
        >
          <TargetIcon />
        </button>
        <button onClick={() => zoom(1.2)} aria-label="Zoom in" title="Zoom in">
          <PlusIcon />
        </button>
        <button
          onClick={() => zoom(1 / 1.2)}
          aria-label="Zoom out"
          title="Zoom out"
        >
          <MinusIcon />
        </button>
      </div>
    </div>
  );
}
