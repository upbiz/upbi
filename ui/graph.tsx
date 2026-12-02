"use client";
import { useEffect, useRef } from "react";
import cytoscape, { type Core } from "cytoscape";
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
  label = "Company knowledge graph",
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selected: string;
  onSelect: (id: string) => void;
  onFind: () => void;
  theme: string;
  label?: string;
}) {
  const host = useRef<HTMLDivElement>(null),
    tooltip = useRef<HTMLSpanElement>(null),
    graph = useRef<Core | null>(null),
    cb = useRef(onSelect),
    auto = useRef(true);
  cb.current = onSelect;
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
    cy.on("tap", "node", (e) =>
      cb.current(e.target.data("parentNode") || e.target.id()),
    );
    cy.on("mouseover", "node", (e) => {
      e.target.connectedEdges().addClass("inspect");
      if (host.current) {
        host.current.style.cursor = "pointer";
        const title = e.target.data("label") || e.target.data("tip");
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
    cy.batch(() => {
      for (const node of nodes) {
        const color = css
          .getPropertyValue("--" + (node.family ?? node.kind))
          .trim();
        const data = {
          id: node.id,
          label: node.label,
          kind: node.kind,
          tip: node.hint,
          parentNode: node.parentNode,
          color,
          size:
            node.kind === "field"
              ? 7
              : node.kind === "company"
                ? 33
                : node.kind === "evidence"
                  ? 12
                  : node.kind === "rule"
                    ? 20
                    : 17,
        };
        all.add(node.id);
        const n = cy.getElementById(node.id);
        if (n.length) {
          n.data(data);
          n.position({ x: node.x, y: node.y });
        } else
          fresh.push(
            cy.add({
              data,
              position: { x: node.x, y: node.y },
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
    if (
      hadNodes &&
      fresh.length &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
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
    }
  }, [nodes, edges, theme]);
  useEffect(() => {
    const cy = graph.current;
    if (cy) {
      cy.nodes().removeClass("focus");
      cy.getElementById(selected).addClass("focus");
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
