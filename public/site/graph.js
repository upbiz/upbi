const namespace = "http://www.w3.org/2000/svg";

const records = [
  {
    id: "company",
    label: "Daybreak Coffee",
    kind: "Company",
    color: "company",
    desktop: [128, 152],
    mobile: [79, 121],
    radius: 14,
    detail: "Two operating locations",
  },
  {
    id: "market",
    label: "Market Kitchen",
    kind: "Location",
    color: "place",
    desktop: [161, 49],
    mobile: [88, 33],
    radius: 8,
    detail: "Participating location",
  },
  {
    id: "kiosk",
    label: "Station Kiosk",
    kind: "Location",
    color: "place",
    desktop: [58, 231],
    mobile: [45, 202],
    radius: 7,
    detail: "Explicitly excluded from catering",
  },
  {
    id: "offering",
    label: "Team Coffee Break",
    kind: "Offering",
    color: "offering",
    desktop: [263, 101],
    mobile: [181, 72],
    radius: 11,
    detail: "Daybreak’s catering offering",
  },
  {
    id: "copy",
    label: "Approved copy",
    kind: "Messaging",
    color: "offering",
    desktop: [371, 40],
    mobile: [242, 22],
    radius: 6,
    detail: "Shared with Promotions",
  },
  {
    id: "rule",
    label: "Order eligibility",
    kind: "Rule",
    color: "rule",
    desktop: [337, 184],
    mobile: [181, 159],
    radius: 12,
    detail: "Market Kitchen minimum",
  },
  {
    id: "evidence",
    label: "Kitchen order sheet",
    kind: "Evidence",
    color: "source",
    desktop: [230, 263],
    mobile: [132, 217],
    radius: 6,
    detail: "Source of proposed minimum",
  },
  {
    id: "pickup",
    label: "Pickup instruction",
    kind: "Knowledge entry",
    color: "source",
    desktop: [444, 256],
    mobile: [265, 213],
    radius: 7,
    detail: "Shared with Support",
  },
  {
    id: "support",
    label: "Support",
    kind: "Connected app",
    color: "app",
    desktop: [544, 175],
    mobile: [332, 151],
    radius: 9,
    detail: "Read-only grant",
  },
  {
    id: "promotions",
    label: "Promotions",
    kind: "Connected app",
    color: "app",
    desktop: [509, 72],
    mobile: [318, 65],
    radius: 9,
    detail: "Read and propose grant",
  },
];

const links = [
  ["company", "market"],
  ["company", "kiosk"],
  ["company", "offering"],
  ["offering", "copy"],
  ["offering", "rule"],
  ["market", "rule"],
  ["rule", "evidence"],
  ["market", "pickup"],
  ["offering", "pickup"],
  ["copy", "promotions", true],
  ["rule", "promotions", true],
  ["rule", "support", true],
  ["pickup", "support", true],
];

function svgNode(name, attributes, text) {
  const node = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createGraph(frame) {
  const canvas = frame.querySelector("[data-graph-canvas]");
  const svg = svgNode("svg", {
    role: "group",
    "aria-label": "Daybreak Coffee interactive company graph",
  });
  canvas.append(svg);
  const state = { approved: false, revoked: false };
  let selected = frame.dataset.graph === "demo" ? "rule" : "offering";
  let mobile = false;
  let initialized = false;
  const nodeElements = new Map();
  const edgeElements = [];
  const lookup = new Map(records.map((record) => [record.id, record]));

  for (const [source, target, access] of links) {
    const line = svgNode("line", {
      class: "graph-edge" + (access ? " access" : ""),
    });
    svg.append(line);
    edgeElements.push({ source, target, line, access });
  }

  for (const record of records) {
    const { id, label, radius, color } = record;
    const group = svgNode("g", {
      class: "graph-node",
      "data-id": id,
      tabindex: "0",
      role: "button",
      "aria-label": "Inspect " + label,
      "aria-pressed": "false",
    });
    const title = svgNode("title", {}, label);
    const hit = svgNode("circle", {
      r: Math.max(radius + 9, 20),
      fill: "transparent",
    });
    const halo = svgNode("circle", { class: "halo", r: radius + 4 });
    const point = svgNode("circle", {
      class: "point",
      r: radius,
      fill: "var(--" + color + ")",
    });
    const text = svgNode(
      "text",
      { "text-anchor": "middle", y: radius + 16 },
      label,
    );
    group.append(title, hit, halo, point, text);
    function choose() {
      selected = id;
      showSelection();
    }
    group.addEventListener("click", choose);
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        choose();
      }
    });
    svg.append(group);
    nodeElements.set(id, group);
  }

  function layout() {
    const isCompact = canvas.clientWidth < 460;
    if (initialized && mobile === isCompact) return;
    initialized = true;
    mobile = isCompact;
    const size = mobile ? "mobile" : "desktop";
    svg.setAttribute("viewBox", mobile ? "0 0 375 252" : "0 0 620 306");
    for (const item of edgeElements) {
      const [x1, y1] = lookup.get(item.source)[size];
      const [x2, y2] = lookup.get(item.target)[size];
      Object.entries({ x1, y1, x2, y2 }).forEach(([name, value]) =>
        item.line.setAttribute(name, value),
      );
    }
    for (const record of records) {
      const [x, y] = record[size];
      const group = nodeElements.get(record.id);
      group.setAttribute("transform", "translate(" + x + " " + y + ")");
      group.querySelector("text").style.fontSize = mobile ? "10.7px" : "";
    }
  }

  function showSelection() {
    for (const [id, element] of nodeElements) {
      element.classList.toggle("is-selected", id === selected);
      element.classList.toggle(
        "inactive",
        state.revoked && id === "promotions",
      );
      element.setAttribute("aria-pressed", String(id === selected));
    }
    for (const item of edgeElements) {
      item.line.classList.toggle(
        "active",
        item.source === selected || item.target === selected,
      );
      item.line.classList.toggle(
        "muted",
        state.revoked && item.target === "promotions",
      );
    }
    const record = lookup.get(selected);
    let detail = record.detail;
    if (selected === "rule")
      detail = (state.approved ? "10" : "12") + " guests at Market Kitchen";
    if (selected === "promotions" && state.revoked) detail = "Grant revoked";
    if (selected === "evidence" && state.approved)
      detail = "Source of approved revision 2";
    frame.querySelector("[data-graph-kind]").textContent = record.kind;
    frame.querySelector("[data-graph-title]").textContent = record.label;
    frame.querySelector("[data-graph-detail]").textContent = detail;
    frame.querySelector("[data-graph-swatch]").style.background =
      "var(--" + record.color + ")";
  }

  layout();
  if ("ResizeObserver" in window) new ResizeObserver(layout).observe(canvas);
  else window.addEventListener("resize", layout);
  showSelection();

  return {
    update(change) {
      Object.assign(state, change);
      showSelection();
    },
    reset() {
      selected = "rule";
      state.approved = false;
      state.revoked = false;
      showSelection();
    },
  };
}
