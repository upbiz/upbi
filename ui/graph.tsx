"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import cytoscape, { type Core } from "cytoscape";
import { arrangeGraph, nodeDiameter } from "./graph-layout";
import {
  MagnifyingGlassIcon,
  TargetIcon,
  PlusIcon,
  MinusIcon,
  BarChartIcon,
  PersonIcon,
  GearIcon,
  RocketIcon,
  ChatBubbleIcon,
  IdCardIcon,
  CodeIcon,
  TokensIcon,
  MixIcon,
} from "@radix-ui/react-icons";
export type GraphNode = {
  id: string;
  label: string;
  kind: string;
  family?: string;
  parentNode?: string;
  hint?: string;
  title?: string;
};
const functionStyles = new Map([
  ["Company", { Icon: IdCardIcon, tone: "company" }],
  ["Product", { Icon: RocketIcon, tone: "offer" }],
  ["Growth", { Icon: BarChartIcon, tone: "rule" }],
  ["Customers", { Icon: ChatBubbleIcon, tone: "evidence" }],
  ["Operations", { Icon: GearIcon, tone: "place" }],
  ["People", { Icon: PersonIcon, tone: "evidence" }],
  ["Technology", { Icon: CodeIcon, tone: "place" }],
  ["Finance", { Icon: TokensIcon, tone: "attribute" }],
]);

const functionStyle = (name: string) =>
  functionStyles.get(name) ?? { Icon: MixIcon, tone: "company" };

function CompanyMark({ name, icon }: { name: string; icon?: string }) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  return (
    <>
      {status !== "ready" && <span className="graph-company-name">{name}</span>}
      {icon && status !== "failed" && (
        <img
          src={icon}
          alt=""
          hidden={status !== "ready"}
          referrerPolicy="no-referrer"
          onLoad={() => setStatus("ready")}
          onError={() => setStatus("failed")}
        />
      )}
    </>
  );
}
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
  companyIcon,
  label = "Company knowledge graph",
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selected: string;
  onSelect: (id: string) => void;
  onFind: () => void;
  theme: string;
  companyIcon?: string;
  label?: string;
}) {
  const host = useRef<HTMLDivElement>(null),
    tooltip = useRef<HTMLSpanElement>(null),
    marks = useRef<HTMLDivElement>(null),
    graph = useRef<Core | null>(null),
    cb = useRef(onSelect),
    auto = useRef(true);
  cb.current = onSelect;
  const positioned = useMemo(() => arrangeGraph(nodes, edges), [nodes, edges]);
  function showLabels() {
    const cy = graph.current;
    if (!cy) return;
    cy.batch(() => cy.nodes().removeClass("label-hidden"));
    const rank = (node: cytoscape.SingularElementArgument) =>
      node.hasClass("hovered")
        ? 10000
        : node.hasClass("focus")
          ? 1000
          : node.data("kind") === "function"
            ? 100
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
        used.some((label) => intersects(rect, label)) ||
        bodies.some(
          (body) => body.id !== node.id() && intersects(rect, body.box),
        )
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
      n.style(
        "font-size",
        Math.max(n.data("kind") === "function" ? 14 : 12, 9 / cy.zoom()),
      );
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
      minZoom: 0.025,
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
            "background-color": color("graph-hub"),
            "border-width": 3,
            "border-color": color("canvas"),
            "outline-width": 1,
            "outline-color": color("muted"),
            "outline-offset": 2,
          },
        },
        {
          selector: 'node[kind="function"]',
          style: {
            "background-color": color("panel"),
            "border-color": "data(color)",
            "border-width": 1.35,
            "font-weight": 700,
            "text-margin-y": 8,
          },
        },
        { selector: 'node[kind="field"]', style: { opacity: 0.77 } },
        { selector: ".label-hidden", style: { "text-opacity": 0 } },
        {
          selector: "node.focus, node.hovered",
          style: {
            "outline-width": 2,
            "outline-color": color("select"),
            "outline-offset": 4,
          },
        },
        {
          selector: 'node[kind="function"].hovered',
          style: {
            "border-width": 2,
            "outline-color": "data(color)",
            "outline-offset": 3,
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
        { selector: "node.dim", style: { opacity: 0.22 } },
        { selector: "edge.dim", style: { opacity: 0.14 } },
        {
          selector: "edge.highlight",
          style: { "line-color": "data(accent)", opacity: 0.8, width: 1.5 },
        },
      ],
    });
    graph.current = cy;
    auto.current = true;
    const moveMarks = () => {
      for (const mark of marks.current?.querySelectorAll<HTMLElement>(
        "[data-graph-node]",
      ) ?? []) {
        const node = cy.getElementById(mark.dataset.graphNode!);
        mark.hidden = node.empty();
        if (node.empty()) continue;
        const { x, y } = node.renderedPosition();
        const zoom = cy.zoom();
        mark.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) scale(${zoom})`;
        mark.classList.toggle("dim", node.hasClass("dim"));
      }
    };
    cy.on("render", moveMarks);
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
      const node = e.target as cytoscape.NodeSingular;
      const branch = node.data("kind") === "function";
      cy.batch(() => {
        node.addClass("hovered");
        if (!branch) {
          node.connectedEdges().addClass("inspect");
          return;
        }
        const ids = new Set([node.id()]);
        const queue = [node];
        for (let i = 0; i < queue.length; i++) {
          queue[i].outgoers("edge[semantic = 0]").forEach((edge) => {
            const child = edge.target();
            if (!ids.has(child.id())) {
              ids.add(child.id());
              queue.push(child);
            }
          });
        }
        cy.nodes()
          .filter(
            (item) => item.data("kind") !== "company" && !ids.has(item.id()),
          )
          .addClass("dim");
        for (const edge of cy.edges()) {
          const withinBranch =
            ids.has(edge.source().id()) && ids.has(edge.target().id());
          const entersBranch =
            edge.source().data("kind") === "company" &&
            edge.target().id() === node.id();
          if (withinBranch || entersBranch)
            edge.data("accent", node.data("color")).addClass("highlight");
          else edge.addClass("dim");
        }
      });
      showLabels();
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
    const clearHover = () => {
      cy.elements().removeClass("inspect hovered highlight dim");
      if (host.current) {
        host.current.style.cursor = "grab";
      }
      hideTooltip();
      showLabels();
    };
    cy.on("mouseout", "node,edge", clearHover);
    cy.on("tap", clearHover);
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
      cy.elements().removeClass("inspect hovered highlight dim");
      for (const node of positioned) {
        const next = { x: node.x, y: node.y };
        const tone =
          node.kind === "function"
            ? functionStyle(node.hint ?? node.label).tone
            : (node.family ??
              { collection: "evidence", card: "offer" }[node.kind] ??
              node.kind);
        const color = css.getPropertyValue("--" + tone).trim();
        const data = {
          id: node.id,
          label: node.kind === "company" ? "" : node.label,
          kind: node.kind,
          tip: node.hint,
          title: node.title ?? node.label,
          parentNode: node.parentNode,
          color,
          size: nodeDiameter(node.kind),
        };
        all.add(node.id);
        const n = cy.getElementById(node.id);
        if (n.length) {
          n.data(data);
          n.position(next);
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
      for (const n of fresh) {
        n.style("opacity", 0.15);
        n.animate(
          { style: { opacity: 1 } },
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
  }, [positioned, edges, theme]);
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
      <div ref={marks} className="graph-marks">
        {nodes
          .filter((node) => node.kind === "company" || node.kind === "function")
          .map((node) => {
            const name = node.title ?? node.label;
            const { Icon, tone } = functionStyle(name);
            if (node.kind === "company")
              return (
                <span
                  key={node.id}
                  className="graph-mark graph-mark-company"
                  data-graph-node={node.id}
                  hidden
                >
                  <CompanyMark
                    key={companyIcon}
                    name={name}
                    icon={companyIcon}
                  />
                </span>
              );
            const highlight = (active: boolean) =>
              graph.current
                ?.getElementById(node.id)
                .emit(active ? "mouseover" : "mouseout");
            return (
              <button
                key={node.id}
                type="button"
                aria-label={name}
                className="graph-mark graph-mark-function"
                data-graph-node={node.id}
                style={{ color: `var(--${tone})` }}
                onFocus={() => highlight(true)}
                onBlur={() => highlight(false)}
                onPointerEnter={() => highlight(true)}
                onPointerLeave={() => highlight(false)}
                onClick={() => {
                  highlight(false);
                  onSelect(node.id);
                }}
                hidden
              >
                <Icon aria-hidden="true" />
              </button>
            );
          })}
      </div>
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
