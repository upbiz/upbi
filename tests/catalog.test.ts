import assert from "node:assert/strict";
import test from "node:test";
import {
  catalogFields,
  catalogValueReferences,
  companyCatalog,
  findCatalogField,
  validateCatalogValue,
  type CatalogValueType,
} from "../server/catalog";
import { digest, profile, registry } from "../server/common";

function placement(card: string, label: string) {
  const field = catalogFields.find(
    (f) => f.path[2] === card && f.label === label,
  );
  assert.ok(field, card + " / " + label);
  return field;
}

test("the published catalog accounts for every reference placement with independent stable identities", () => {
  const names: Record<string, string> = companyCatalog.referenceCardNames;
  const sourcePaths = catalogFields.map(
    ({ path: [area, collection, card, field] }) => [
      area,
      collection,
      names[card] ?? card,
      field,
    ],
  );
  // Computed independently from the ordered four path columns of the supplied CSV.
  assert.equal(
    digest(sourcePaths),
    "041170b5ff7fb0562c50f15535d47f374f280285d558f5410a55b20d6329408d",
  );
  assert.equal(
    new Set(sourcePaths.map((path) => JSON.stringify(path))).size,
    401,
  );
  assert.equal(new Set(sourcePaths.map((path) => path[0])).size, 14);
  assert.equal(
    new Set(sourcePaths.map((path) => JSON.stringify(path.slice(0, 2)))).size,
    67,
  );
  assert.equal(new Set(sourcePaths.map((path) => path[2])).size, 84);
  assert.equal(new Set(catalogFields.map((field) => field.label)).size, 316);
  assert.equal(new Set(catalogFields.map((field) => field.id)).size, 401);
  assert.equal(new Set(catalogFields.map((field) => field.termId)).size, 396);
  assert.equal(companyCatalog.id, "company.catalog@1.0.0");
  for (const field of catalogFields) {
    assert.match(field.id, /^fld_\d{4}$/u);
    assert.equal(findCatalogField(field.id), field);
    assert.equal(field.label, field.path[3]);
    assert.ok(field.meaning && field.sourceHint && field.subject);
    assert.deepEqual([field.review, field.visibility], ["pending", "private"]);
    assert.ok(Object.hasOwn(companyCatalog.valueTypes, field.valueType));
    assert.equal(Object.hasOwn(field, "value"), false);
    assert.equal(Object.hasOwn(field, "example"), false);
  }
  assert.doesNotMatch(
    JSON.stringify(companyCatalog),
    /Northline|Not supplied|Example Grocer Group/u,
  );
});

test("new field meanings preserve the published profile and distinguish similar-looking records", () => {
  assert.equal(
    digest(profile),
    "d104778e93e3d073899ad8c86b2ab1153e0461249697820f1c18aa2ab931bd53",
  );
  assert.equal(
    digest(registry),
    "30ef1ed670731c459752b5810e29d29003e25b3eb07146ffab74be39094ee2a3",
  );
  const identityNames = catalogFields.filter(
    (f) => f.termId === "identity:name",
  );
  assert.deepEqual(identityNames.map((f) => f.subject).sort(), [
    "Organization",
    "Place",
    "Product",
    "Service",
  ]);
  assert.ok(
    identityNames.every(
      (f) => f.valueType === "text" && f.cardinality === "one",
    ),
  );
  assert.equal(placement("Company", "Business summary").valueType, "text");
  assert.equal(
    placement("Market overview", "Business summary").valueType,
    "recordRef",
  );
  assert.equal(
    placement("Campaign brief", "Approved message").referenceTarget,
    "ApprovedCopy",
  );
  assert.equal(placement("Role profile", "Required skills").valueType, "text");
  assert.equal(placement("Work type", "Required skills").valueType, "text");
  assert.equal(
    placement("Renewal Skill", "Review trigger").path[2],
    "Renewal Skill",
  );
  assert.equal(
    catalogFields.some(
      (f) => f.termId.startsWith("fixture:") || f.termId.startsWith("order:"),
    ),
    false,
  );
  const field = placement("Operating location", "Location name");
  const renamed = { ...field, label: "Site" };
  assert.equal(validateCatalogValue(renamed, "Site A"), true);
  assert.equal(findCatalogField(field.id)?.label, "Location name");
});

test("each placement can receive and round-trip a typed value under its published cardinality", () => {
  const examples: Record<CatalogValueType, unknown> = {
    text: "Reviewed wording",
    identifier: "00031-B",
    hostname: "example.org",
    url: "https://www.linkedin.com/company/example",
    recordRef: { recordId: "record-1" },
    sourceRef: { sourceId: "source-1" },
    fieldRef: { fieldId: placement("Company", "Display name").id },
    component: { itemId: "item-1", quantity: { amount: "2.50", unit: "kg" } },
    quantity: { amount: "10.00", unit: "cartons" },
    money: { amount: "12.34", currency: "EUR" },
    currencyCode: "JPY",
    duration: { amount: "1.5", unit: "business days" },
    timeRule: { rule: "On the first business day after the quarter closes" },
    localSchedule: {
      description: "By the start of the working day",
      timeZone: "America/Chicago",
    },
    sizeRanges: { employeeCount: { min: 11 }, locationCount: { max: 3 } },
  };
  for (const field of catalogFields) {
    const member = examples[field.valueType];
    const value = field.cardinality === "one" ? member : [member];
    assert.equal(
      validateCatalogValue(field.id, JSON.parse(JSON.stringify(value))),
      true,
      field.id,
    );
    assert.equal(validateCatalogValue(field, null), false, field.id);
    if (field.cardinality !== "one") {
      assert.equal(validateCatalogValue(field, member), false, field.id);
      assert.equal(validateCatalogValue(field, []), false, field.id);
    }
  }
  assert.equal(validateCatalogValue("unpublished-id", "example"), false);
});

test("quantities, periods and ambiguous size ranges cannot silently change meaning", () => {
  const price = placement("Price plan", "Published price");
  for (const bad of [
    450,
    { amount: 450, currency: "USD" },
    { amount: "450" },
    { amount: "1e2", currency: "USD" },
    { amount: "2", currency: "usd" },
    { amount: "2", currency: "ZZZ" },
  ]) {
    assert.equal(validateCatalogValue(price, bad), false);
  }
  const time = placement("Financial measure", "Reporting period");
  assert.equal(validateCatalogValue(time, { rule: "Monthly" }), true);
  assert.equal(
    validateCatalogValue(time, {
      start: "2024-02-01",
      endExclusive: "2024-03-01",
    }),
    true,
  );
  assert.equal(validateCatalogValue(time, { on: "2024-02-29" }), true);
  for (const bad of [
    "Monthly",
    { on: "2025-02-29" },
    { rule: "Monthly", on: "2025-02-01" },
    { start: "2025-02-01", endExclusive: "2025-02-01" },
  ]) {
    assert.equal(validateCatalogValue(time, bad), false);
  }
  const sizes = placement("Ideal customer profile", "Target company size");
  for (const ambiguous of [
    "10 to 20",
    { min: 10, max: 20 },
    { employeeCount: {} },
    { locationCount: { min: 3, max: 2 } },
    { employeeCount: { min: 1.5 } },
  ]) {
    assert.equal(validateCatalogValue(sizes, ambiguous), false);
  }
  const hours = placement("Operating location", "Public hours");
  assert.equal(
    validateCatalogValue(hours, { description: "Published local hours" }),
    true,
  );
  assert.equal(
    validateCatalogValue(hours, {
      description: "By noon",
      timeZone: "not/a/zone",
    }),
    false,
  );
  const duration = placement("Work type", "Expected duration");
  assert.equal(
    validateCatalogValue(duration, { amount: "2", unit: "calendar days" }),
    true,
  );
  assert.equal(
    validateCatalogValue(duration, { amount: "-1", unit: "calendar days" }),
    false,
  );
});

test("all required links are enumerable and invalid or duplicate references fail closed", () => {
  const bom = placement("Bill of materials", "Components");
  const part = {
    itemId: "component-id",
    quantity: { amount: "1", unit: "piece" },
  };
  assert.deepEqual(catalogValueReferences(bom, [part]), {
    recordIds: ["component-id"],
    sourceIds: [],
  });
  assert.equal(
    validateCatalogValue(bom, [
      part,
      { quantity: { unit: "piece", amount: "1" }, itemId: "component-id" },
    ]),
    false,
  );
  assert.equal(
    validateCatalogValue(bom, [
      { ...part, quantity: { amount: "0", unit: "piece" } },
    ]),
    false,
  );
  assert.deepEqual(
    catalogValueReferences(placement("Financial measure", "Data source"), {
      sourceId: "ledger-id",
    }),
    { recordIds: [], sourceIds: ["ledger-id"] },
  );
  assert.deepEqual(
    catalogValueReferences(placement("Campaign brief", "Approved message"), {
      recordId: "copy-id",
    }),
    { recordIds: ["copy-id"], sourceIds: [] },
  );
  assert.throws(
    () =>
      catalogValueReferences(placement("Campaign brief", "Approved message"), {
        displayName: "Use current copy",
      }),
    TypeError,
  );
  const allowlist = placement("Partner program", "Fields approved for display");
  assert.equal(
    validateCatalogValue(allowlist, [{ fieldId: "secret-record-id" }]),
    false,
  );
  const steps = placement("Work instruction", "Steps");
  assert.equal(validateCatalogValue(steps, ["Check", "Adjust", "Check"]), true);
  const profileUrl = placement("Industry expert", "LinkedIn URL");
  assert.equal(
    validateCatalogValue(
      profileUrl,
      "https://linkedin.com.example.org/company/test",
    ),
    false,
  );
  assert.equal(
    validateCatalogValue(
      profileUrl,
      "https://name:password@linkedin.com/company/test",
    ),
    false,
  );
});
