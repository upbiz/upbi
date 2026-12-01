import type { Workspace } from "@/server/workspace";
import type { GraphNode, GraphEdge } from "./graph";
export function graphModel(w: Workspace) {
  const c = w.context,
    business = c.business!,
    offer = c.offerings[0];
  const market = c.rules.find((r) => r.participation === "included")!,
    kiosk = c.rules.find((r) => r.participation === "excluded");
  const location = c.locations.find((l) => l.id === market.locationId)!,
    excluded = c.locations.find((l) => l.id === kiosk?.locationId);
  const audience = c.audiences[0],
    copy = c.approvedCopy[0],
    pickup = c.entries.find((e) => e.condition?.kind === "beforeLocalTime")!;
  const presentation = w.display.find((d) => d.record_id === market.id);
  const proof = w.reviews.find((r) => r.recordId === market.id),
    evidence = proof?.evidence.id;
  const nodes: GraphNode[] = [],
    edges: GraphEdge[] = [];
  function n(id: string, label: string, x: number, y: number, kind: string) {
    nodes.push({ id, label, x, y, kind });
  }
  function edge(from: string, to: string, label?: string) {
    edges.push({ from, to, label });
  }
  function leaves(
    parent: string,
    points: [number, number, string][],
    kind: string,
  ) {
    points.forEach(([x, y, hint], i) => {
      const id = parent + "-field-" + i;
      nodes.push({
        id,
        label: "",
        x,
        y,
        kind: "field",
        family: kind,
        parentNode: parent,
        hint,
      });
      edge(parent, id);
    });
  }
  n(business.id, business.name.replace(/ Coffee$/, ""), 305, 70, "company");
  n(offer.id, offer.name.replace(" Break", "\nBreak"), 148, 213, "offer");
  n(location.id, location.name, 354, 193, "place");
  n(market.id, presentation?.title ?? "Order eligibility", 346, 322, "rule");
  if (excluded) {
    n(excluded.id, excluded.name, 208, 465, "company");
    edge(offer.id, excluded.id, "Excluded");
  }
  n(audience.id, "Audience", 522, 93, "attribute");
  n(copy.id, "Approved\nmessage", 555, 221, "attribute");
  n(pickup.id, "Pickup\ninstruction", 545, 364, "attribute");
  if (evidence) {
    n(evidence, "Evidence", 459, 471, "evidence");
    edge(market.id, evidence);
  }
  edge(business.id, offer.id);
  edge(business.id, location.id);
  edge(offer.id, location.id);
  edge(location.id, market.id);
  edge(offer.id, market.id);
  edge(offer.id, audience.id);
  edge(market.id, pickup.id);
  edge(offer.id, copy.id);
  leaves(
    business.id,
    [
      [255, 14, "Display name"],
      [337, 0, "Operating locations"],
      [397, 39, "Offerings"],
    ],
    "company",
  );
  leaves(
    offer.id,
    [
      [33, 174, "Offering name"],
      [71, 122, "Approved message"],
      [37, 254, "Intended audience"],
      [90, 286, "Linked records"],
      [162, 88, "Locations"],
    ],
    "offer",
  );
  leaves(
    audience.id,
    [
      [478, 81, "Offering"],
      [543, 33, "Intended audience"],
      [581, 53, "Source"],
    ],
    "attribute",
  );
  leaves(
    copy.id,
    [
      [588, 154, "Approved message"],
      [624, 198, "Source"],
    ],
    "attribute",
  );
  leaves(
    pickup.id,
    [
      [583, 327, "Applies before local time"],
      [592, 411, "Linked records"],
      [568, 445, "Source"],
    ],
    "attribute",
  );
  if (excluded)
    leaves(
      excluded.id,
      [
        [90, 403, "Location name"],
        [42, 390, "Operating locations"],
        [61, 466, "Excluded"],
      ],
      "company",
    );
  if (evidence)
    leaves(
      evidence,
      [
        [500, 428, "Submitted by"],
        [507, 500, "Source"],
      ],
      "evidence",
    );
  return {
    nodes,
    presentation,
    edges,
    market,
    location,
    offer,
    business,
    kiosk,
    excluded,
    audience,
    copy,
    pickup,
    proof,
    evidence,
  };
}
