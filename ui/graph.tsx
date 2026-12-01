"use client";
import { useEffect, useRef } from "react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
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
export type GraphEdge = { from: string; to: string; label?: string };
export function Graph({
  nodes,
  edges,
  selected,
  onSelect,
  onFind,
  theme,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selected: string;
  onSelect: (id: string) => void;
  onFind: () => void;
  theme: string;
}) {
  const host = useRef<HTMLDivElement>(null),
    graph = useRef<Core | null>(null),
    cb = useRef(onSelect);
  cb.current = onSelect;
  useEffect(() => {
    if (!host.current) return;
    const styles = getComputedStyle(host.current);
    const color = (name: string) => styles.getPropertyValue("--" + name).trim();
    const elements: ElementDefinition[] = [
      ...nodes.map((n) => ({
        data: {
          id: n.id,
          label: n.label,
          kind: n.kind,
          parentNode: n.parentNode,
          tip: n.hint,
          color: color(n.family ?? n.kind),
          size: n.kind === "field" ? 8 : n.kind === "rule" ? 24 : 19,
        },
        position: { x: n.x, y: n.y },
      })),
      ...edges.map((e) => ({
        data: {
          id: "edge-" + e.from + "-" + e.to,
          source: e.from,
          target: e.to,
          label: e.label ?? "",
        },
      })),
    ];
    const cy = cytoscape({
      container: host.current,
      elements,
      layout: { name: "preset", fit: false },
      minZoom: 0.35,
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
            "font-family": "Arial, sans-serif",
            "font-size": 15,
            "font-weight": 600,
            color: color("ink"),
            "text-halign": "right",
            "text-valign": "center",
            "text-margin-x": 7,
            "text-wrap": "wrap",
            "text-outline-color": color("canvas"),
            "text-outline-width": 2,
          },
        },
        { selector: 'node[kind="rule"]', style: { "font-weight": 700 } },
        { selector: 'node[kind="field"]', style: { opacity: 0.7 } },
        {
          selector: ".focus",
          style: {
            "border-width": 2,
            "border-color": color("select"),
            "border-style": "solid",
            "outline-width": 2,
            "outline-color": color("select"),
            "outline-offset": 3,
          },
        },
        {
          selector: "edge",
          style: {
            width: 1.2,
            "line-color": color("edge"),
            "curve-style": "straight",
            events: "no",
          },
        },
        {
          selector: 'edge[label != ""]',
          style: {
            label: "data(label)",
            "line-style": "dashed",
            "font-size": 10,
            "font-family": "Arial",
            "text-background-opacity": 1,
            "text-background-color": color("canvas"),
            "text-background-padding": "4px",
            color: color("muted"),
          },
        },
      ],
    });
    graph.current = cy;
    function fit() {
      cy.resize();
      cy.fit(undefined, 30);
      if (cy.zoom() > 1.42)
        cy.zoom({
          level: 1.42,
          renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
        });
    }
    const ro = new ResizeObserver(fit);
    ro.observe(host.current);
    fit();
    cy.on("tap", "node", (e) =>
      cb.current(e.target.data("parentNode") || e.target.id()),
    );
    cy.on("mouseover", "node", (e) => {
      if (host.current) {
        host.current.style.cursor = "pointer";
        host.current.title = e.target.data("tip") || e.target.data("label");
      }
    });
    cy.on("mouseout", "node", () => {
      if (host.current) {
        host.current.style.cursor = "grab";
        host.current.title = "";
      }
    });
    return () => {
      ro.disconnect();
      cy.destroy();
      graph.current = null;
    };
  }, [nodes, edges, theme]);
  useEffect(() => {
    graph.current?.nodes().removeClass("focus");
    graph.current?.getElementById(selected).addClass("focus");
  }, [selected, nodes, edges, theme]);
  const zoom = (m: number) => {
    const cy = graph.current;
    if (cy)
      cy.zoom({
        level: cy.zoom() * m,
        renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
      });
  };
  return (
    <div className="graph-area">
      <div
        ref={host}
        className="graph-canvas"
        aria-label="Daybreak knowledge graph"
      />
      <div className="graph-tools">
        <button onClick={onFind} aria-label="Find record" title="Find record">
          <MagnifyingGlassIcon />
        </button>
        <button
          onClick={() => graph.current?.fit(undefined, 30)}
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
