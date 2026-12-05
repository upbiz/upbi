import { readFileSync } from "node:fs";
const map = JSON.parse(
  readFileSync(new URL("./crm-mapping.json", import.meta.url)),
);
export function mapCompany(row, permissions) {
  if (!permissions.contribute) throw Error("Contribution unavailable");
  return Object.entries(row.properties)
    .filter(([key]) => permissions.read.includes(key))
    .map(([key, raw]) => {
      const rule = map.properties[key],
        source = {
          system: "crm-fixture",
          id: row.id,
          key,
          raw,
          mapping: map.id,
        };
      if (!rule?.target) return { source, outcome: "unsupported" };
      let value = raw,
        outcome = "exact";
      if (rule.kind === "nonnegative integer") {
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)))
          return { source, outcome: "ambiguous" };
        value = Number(raw);
      }
      if (rule.kind === "uppercase") {
        if (!/^[a-z]{2}$/i.test(raw)) return { source, outcome: "ambiguous" };
        value = raw.toUpperCase();
      }
      if (rule.kind === "classification") {
        value = rule.values[raw] ?? raw;
        if (!rule.values[raw]) outcome = "partial";
      }
      if (rule.kind === "reported locality") outcome = "partial";
      return { source, outcome, target: rule.target, value };
    });
}
