import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { promotions } from "../clients/promotions";
import { support } from "../clients/support";
import cases from "../docs/contract/examples/decision-cases.json";
const fixture = (name: string) =>
  JSON.parse(readFileSync("docs/contract/examples/" + name + ".json", "utf8"));
test("Both reference clients independently evaluate the published order and pickup examples", async (t) => {
  let snapshot: any;
  const origin = "https://example.test";
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const url = new URL(input);
    const response = url.pathname.endsWith("/discover")
      ? {
          businessId: snapshot.business.id,
          issuer: snapshot.issuer,
          profiles: [{ id: snapshot.profile, readHref: "/api/v1/context" }],
        }
      : url.pathname.endsWith("/related")
        ? { items: snapshot.entries }
        : snapshot;
    return Response.json(response);
  });
  for (const role of ["promotions", "support"])
    for (const stage of ["before", "after"] as const) {
      const client =
        role === "promotions"
          ? promotions(origin, "test")
          : support(origin, "test");
      for (const c of cases.eligibility) {
        snapshot = fixture(
          "daybreak-" + role + (stage === "after" ? "-after" : ""),
        );
        const rule = snapshot.rules.find(
          (r: any) => r.locationId === c.order.locationId,
        );
        if (c.sampleRuleOverride?.omitPair)
          snapshot.rules = snapshot.rules.filter((r: any) => r !== rule);
        if (c.sampleRuleOverride?.minimumGuests)
          rule.minimumGuests = c.sampleRuleOverride.minimumGuests;
        const result = await client.run({
          offeringId: c.order.offeringId ?? "",
          locationId: c.order.locationId ?? "",
          guestCount: c.order.guestCount ?? NaN,
        });
        assert.equal(
          result.eligibility,
          c[stage],
          role + " " + stage + " " + c.id,
        );
      }
    }
  for (const c of cases.pickup) {
    snapshot = fixture(
      c.businessId === "b2J"
        ? "juniper-support"
        : "daybreak-support" + (c.stage === "after" ? "-after" : ""),
    );
    const result = await support(origin, "test").run(c);
    assert.equal(
      result.pickup.mode,
      c.use === "quote-condition-only" ? "conditional" : c.use,
    );
    if (c.businessId === "b2J" && c.use === "apply")
      assert.equal(
        result.pickup.text,
        "For pickup before 7 a.m. local time, ring the side-door bell.",
      );
  }
});
