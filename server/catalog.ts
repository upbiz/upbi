import definition from "../docs/contract/company-catalog.json";

export type CatalogValueType = keyof typeof definition.valueTypes;
export type CatalogField = {
  readonly id: string;
  readonly termId: string;
  readonly label: string;
  readonly path: readonly [string, string, string, string];
  readonly subject: string;
  readonly meaning: string;
  readonly valueType: CatalogValueType;
  readonly cardinality: "one" | "many" | "ordered";
  readonly unit?: string;
  readonly referenceTarget?: string;
  readonly urlHost?: string;
  readonly sourceHint: string;
  readonly review: "pending";
  readonly visibility: "private";
};

type CompanyCatalog = Omit<typeof definition, "fields"> & {
  readonly fields: readonly CatalogField[];
};
export const companyCatalog = definition as unknown as CompanyCatalog;
export const catalogFields = companyCatalog.fields;
const fieldsById = new Map(catalogFields.map((field) => [field.id, field]));
const durationUnits = new Set(companyCatalog.durationUnits);
const currencyNames = new Intl.DisplayNames("en", {
  type: "currency",
  fallback: "none",
});

export function findCatalogField(id: string): CatalogField | undefined {
  return fieldsById.get(id);
}

type Fields = Record<string, unknown>;
function isObject(value: unknown): value is Fields {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function hasKeys(value: Fields, required: string[], optional: string[] = []) {
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every(
      (key) => required.includes(key) || optional.includes(key),
    )
  );
}

const text = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;
const recordId = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(v);
const decimal = (v: unknown): v is string =>
  typeof v === "string" && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(v);
const positiveDecimal = (v: unknown) =>
  decimal(v) && !v.startsWith("-") && /[1-9]/u.test(v);
const currency = (v: unknown) =>
  typeof v === "string" &&
  /^[A-Z]{3}$/u.test(v) &&
  currencyNames.of(v) !== undefined;

function date(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
    return false;
  const instant = new Date(value + "T00:00:00.000Z");
  return (
    Number.isFinite(instant.getTime()) &&
    instant.toISOString().slice(0, 10) === value
  );
}

function timeRule(value: Fields): boolean {
  if (hasKeys(value, ["on"])) return date(value.on);
  if (hasKeys(value, ["rule"])) return text(value.rule);
  return (
    hasKeys(value, ["start", "endExclusive"]) &&
    date(value.start) &&
    date(value.endExclusive) &&
    value.start < value.endExclusive
  );
}

function timeZone(value: unknown): boolean {
  if (!text(value) || /^[+-]/u.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function urlForField(value: unknown, field: CatalogField): boolean {
  if (
    !text(value) ||
    !/^https?:\/\/[^/\\\s]/iu.test(value) ||
    /[\\\s]/u.test(value)
  )
    return false;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase().replace(/\.$/u, "");
    return Boolean(
      host &&
      !parsed.username &&
      !parsed.password &&
      (!field.urlHost ||
        host === field.urlHost ||
        host.endsWith("." + field.urlHost)),
    );
  } catch {
    return false;
  }
}

function countRange(value: unknown): boolean {
  if (!isObject(value) || !hasKeys(value, [], ["min", "max"])) return false;
  const valid = (n: unknown): n is number =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  const hasMin = Object.hasOwn(value, "min");
  const hasMax = Object.hasOwn(value, "max");
  if (
    !(hasMin || hasMax) ||
    (hasMin && !valid(value.min)) ||
    (hasMax && !valid(value.max))
  )
    return false;
  return !valid(value.min) || !valid(value.max) || value.min <= value.max;
}

function sizeRanges(value: Fields): boolean {
  const dimensions = ["employeeCount", "locationCount"];
  return (
    hasKeys(value, [], dimensions) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every(countRange)
  );
}

function quantity(value: unknown): value is { amount: string; unit: string } {
  return (
    isObject(value) &&
    hasKeys(value, ["amount", "unit"]) &&
    decimal(value.amount) &&
    text(value.unit)
  );
}

function validMember(field: CatalogField, value: unknown): boolean {
  switch (field.valueType) {
    case "text":
    case "identifier":
      return text(value);
    case "hostname":
      return (
        typeof value === "string" &&
        value.length <= 253 &&
        value
          .split(".")
          .every((label) =>
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label),
          )
      );
    case "url":
      return urlForField(value, field);
    case "currencyCode":
      return currency(value);
    case "quantity":
      return quantity(value);
  }
  if (!isObject(value)) return false;
  switch (field.valueType) {
    case "recordRef":
      return hasKeys(value, ["recordId"]) && recordId(value.recordId);
    case "sourceRef":
      return hasKeys(value, ["sourceId"]) && recordId(value.sourceId);
    case "fieldRef":
      return (
        hasKeys(value, ["fieldId"]) &&
        typeof value.fieldId === "string" &&
        fieldsById.has(value.fieldId)
      );
    case "component":
      return (
        hasKeys(value, ["itemId", "quantity"]) &&
        recordId(value.itemId) &&
        quantity(value.quantity) &&
        positiveDecimal(value.quantity.amount)
      );
    case "duration":
      return (
        hasKeys(value, ["amount", "unit"]) &&
        positiveDecimal(value.amount) &&
        typeof value.unit === "string" &&
        durationUnits.has(value.unit)
      );
    case "money":
      return (
        hasKeys(value, ["amount", "currency"]) &&
        decimal(value.amount) &&
        currency(value.currency)
      );
    case "localSchedule":
      return (
        hasKeys(value, ["description"], ["timeZone"]) &&
        text(value.description) &&
        (!Object.hasOwn(value, "timeZone") || timeZone(value.timeZone))
      );
    case "timeRule":
      return timeRule(value);
    case "sizeRanges":
      return sizeRanges(value);
  }
}

function orderedKeys(value: unknown): unknown {
  if (isObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, orderedKeys(value[key])]),
    );
  }
  return value;
}

function resolveField(
  fieldOrId: CatalogField | string,
): CatalogField | undefined {
  return findCatalogField(
    typeof fieldOrId === "string" ? fieldOrId : fieldOrId.id,
  );
}

/** Shape validation only. Callers must also check the actor, source and linked-record permissions. */
export function validateCatalogValue(
  fieldOrId: CatalogField | string,
  value: unknown,
): boolean {
  const field = resolveField(fieldOrId);
  if (!field) return false;
  if (field.cardinality === "one") return validMember(field, value);
  if (!Array.isArray(value) || !value.length) return false;
  const seen = new Set<string>();
  for (const element of value) {
    if (!validMember(field, element)) return false;
    if (field.cardinality === "many") {
      const key = JSON.stringify(orderedKeys(element));
      if (seen.has(key)) return false;
      seen.add(key);
    }
  }
  return true;
}

/** Every required link must be authorized before a caller releases the value. */
export function catalogValueReferences(
  fieldOrId: CatalogField | string,
  value: unknown,
): {
  recordIds: string[];
  sourceIds: string[];
} {
  const field = resolveField(fieldOrId);
  if (!field || !validateCatalogValue(field, value))
    throw new TypeError("Invalid catalog value.");
  const recordIds = new Set<string>();
  const sourceIds = new Set<string>();
  const members: unknown[] = Array.isArray(value) ? value : [value];
  for (const member of members) {
    if (!isObject(member)) continue;
    if (field.valueType === "recordRef")
      recordIds.add(member.recordId as string);
    if (field.valueType === "component") recordIds.add(member.itemId as string);
    if (field.valueType === "sourceRef")
      sourceIds.add(member.sourceId as string);
  }
  return { recordIds: [...recordIds], sourceIds: [...sourceIds] };
}
