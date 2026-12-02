// Navigation groups are a UI projection of the published catalog paths.
const groups = [
  [
    "Company",
    "Company profile",
    "Strategy and direction",
    "Risk, legal and compliance",
    "Workspace records",
  ],
  ["Product", "Products, services and development"],
  ["Growth", "Marketing and sales", "Partnerships and external relationships"],
  ["Customers", "Customer support and retention"],
  [
    "Operations",
    "Service delivery and projects",
    "Purchasing, inventory and fulfillment",
    "Facilities and assets",
    "Business improvement and knowledge",
  ],
  ["People", "People and HR"],
  ["Technology", "Technology, data and systems"],
  ["Finance", "Finance and accounting"],
] as const;

export const companyFunctions = groups.map(([name, primary], order) => ({
  id: "function:" + primary,
  name,
  order,
}));

const functions = new Map<string, (typeof companyFunctions)[number]>(
  groups.flatMap(([, primary, ...areas], order) =>
    [primary, ...areas].map((area) => [area, companyFunctions[order]] as const),
  ),
);

export function navigationFunction(area: string) {
  return (
    functions.get(area) ?? {
      id: "function:" + area,
      name: area,
      order: groups.length,
    }
  );
}

export const functionLabel = (area: string) => navigationFunction(area).name;
