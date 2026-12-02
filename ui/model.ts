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
  function n(id: string, label: string, kind: string) {
    nodes.push({ id, label, kind });
  }
  function edge(from: string, to: string, label?: string) {
    edges.push({ from, to, label });
  }
  function leaves(parent: string, fields: string[], kind: string) {
    fields.forEach((hint, i) => {
      const id = parent + "-field-" + i;
      nodes.push({
        id,
        label: "",
        kind: "field",
        family: kind,
        parentNode: parent,
        hint,
      });
      edge(parent, id);
    });
  }
  n(business.id, business.name, "company");
  n(offer.id, offer.name.replace(" Break", "\nBreak"), "offer");
  n(location.id, location.name, "place");
  n(market.id, presentation?.title ?? "Order eligibility", "rule");
  if (excluded) {
    n(excluded.id, excluded.name, "place");
    edge(offer.id, excluded.id, "Excluded");
  }
  n(audience.id, "Audience", "attribute");
  n(copy.id, "Approved\nmessage", "attribute");
  n(pickup.id, "Pickup\ninstruction", "attribute");
  if (evidence) {
    n(evidence, "Evidence", "evidence");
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
    ["Display name", "Operating locations", "Offerings"],
    "company",
  );
  leaves(
    offer.id,
    [
      "Offering name",
      "Approved message",
      "Intended audience",
      "Linked records",
      "Locations",
    ],
    "offer",
  );
  leaves(audience.id, ["Offering", "Intended audience", "Source"], "attribute");
  leaves(copy.id, ["Approved message", "Source"], "attribute");
  leaves(
    pickup.id,
    ["Applies before local time", "Linked records", "Source"],
    "attribute",
  );
  if (excluded)
    leaves(
      excluded.id,
      ["Location name", "Operating locations", "Excluded"],
      "place",
    );
  if (evidence) leaves(evidence, ["Submitted by", "Source"], "evidence");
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
