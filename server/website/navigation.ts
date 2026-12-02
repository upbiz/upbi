import type { WebRecord } from "./types";

const connectorCollections: Record<string, readonly [string, string]> = {
  drive: ["Business improvement and knowledge", "Imported documents"],
  notion: ["Business improvement and knowledge", "Imported documents"],
  hubspot: ["Marketing and sales", "CRM records"],
  salesforce: ["Marketing and sales", "Opportunity outcomes"],
  stripe: ["Customer support and retention", "Subscription outcomes"],
  quickbooks: ["Finance and accounting", "Profit and loss"],
};

export function findingNavigation(
  key: string,
  kind: string,
  label: string,
): WebRecord["navigationPath"] {
  if (key === "contact")
    return [
      "Customer support and retention",
      "Support channels",
      "Contact route",
      label,
    ];
  if (key === "overview")
    return ["Company profile", "Identity", "Company overview", label];
  if (kind === "ICP")
    return ["Marketing and sales", "Market profile", label, "Profile summary"];
  if (!key.startsWith("source:")) return;

  const [, provider, first, itemKind] = key.split(":", 4);
  const [fn, collection] =
    provider === "hubspot" && itemKind === "outcome"
      ? ["Marketing and sales", "Deal outcomes"]
      : provider === "drive" && first === "policy"
        ? ["Service delivery and projects", "Policies and SOPs"]
        : ((Object.hasOwn(connectorCollections, provider)
            ? connectorCollections[provider]
            : undefined) ?? ["Workspace records", "Connected evidence"]);
  return [fn, collection, label, label];
}
