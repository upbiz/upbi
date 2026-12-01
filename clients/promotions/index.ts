// Standalone reference client. This module depends only on the published HTTP contract.
type Row = { id: string; revision: number; type: string; [key: string]: any };
type Snapshot = {
  business: Row;
  offerings: Row[];
  locations: Row[];
  rules: Row[];
  audiences: Row[];
  approvedCopy: Row[];
  entries: Row[];
};
export type PromotionOrder = {
  offeringId: string;
  locationId: string;
  guestCount: number;
  pickupAt?: string | null;
};
const profile = "order.context@1.0.0-rc.1";
export class PromotionsError extends Error {
  constructor(public status: number) {
    super("Promotions request failed (" + status + ")");
  }
}
export function promotions(
  base: string,
  bearer: string,
  transport: typeof fetch = fetch,
) {
  const origin = new URL(base).origin;
  async function request(path: string, init?: RequestInit) {
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new PromotionsError(400);
    const response = await transport(url, {
      ...init,
      cache: "no-store",
      redirect: "error",
      headers: { Authorization: "Bearer " + bearer, ...init?.headers },
    });
    if (!response.ok) throw new PromotionsError(response.status);
    return response.json();
  }
  async function read(): Promise<Snapshot> {
    const discovery = await request("/api/v1/discover");
    const link = discovery.profiles.find(
      (p: { id: string }) => p.id === profile,
    );
    if (!link) throw new PromotionsError(406);
    const snapshot = await request(link.readHref);
    if (
      snapshot.profile !== profile ||
      snapshot.issuer !== discovery.issuer ||
      snapshot.business?.id !== discovery.businessId
    )
      throw new PromotionsError(502);
    return snapshot;
  }
  async function run(order: PromotionOrder) {
    const data = await read();
    const offering = data.offerings.find((o) => o.id === order.offeringId);
    const place = data.locations.find((l) => l.id === order.locationId);
    const candidates = data.rules.filter(
      (r) =>
        r.offeringId === order.offeringId && r.locationId === order.locationId,
    );
    const policy = candidates.length === 1 ? candidates[0] : undefined;
    let eligibility: "eligible" | "ineligible" | "unknown" = "unknown";
    let minimum: number | null = null;
    if (
      offering &&
      place &&
      Number.isSafeInteger(order.guestCount) &&
      order.guestCount > 0 &&
      policy &&
      Array.isArray(policy.minimumGuests)
    ) {
      if (
        policy.participation === "excluded" &&
        policy.minimumGuests.length === 0
      )
        eligibility = "ineligible";
      if (
        policy.participation === "included" &&
        policy.minimumGuests.length > 0
      ) {
        const first = policy.minimumGuests[0];
        if (
          Number.isSafeInteger(first) &&
          first > 0 &&
          policy.minimumGuests.every((n: unknown) => n === first)
        ) {
          minimum = first;
          eligibility = order.guestCount >= first ? "eligible" : "ineligible";
        }
      }
    }
    const links = offering
      ? await request(
          "/api/v1/records/" +
            encodeURIComponent(offering.id) +
            "/related?relation=entry%3Aabout&direction=in&profile=" +
            profile,
        )
      : { items: [] };
    const approvedCopy = data.approvedCopy
      .filter((r) => r.offeringId === offering?.id)
      .map((r) => r.text);
    const audience = data.audiences
      .filter((r) => r.offeringId === offering?.id)
      .map((r) => r.text);
    const answer =
      eligibility === "unknown"
        ? "Eligibility cannot be determined for this order."
        : eligibility === "eligible"
          ? "Include this order in the promotion."
          : "Exclude this order from the promotion.";
    return {
      eligibility,
      minimum,
      revision: policy?.revision ?? null,
      answer,
      audience,
      approvedCopy,
      pickupEntries: links.items.length,
    };
  }
  async function propose(
    order: PromotionOrder,
    minimum: number,
    evidence: { label: string; excerpt: string },
    key: string,
  ) {
    const data = await read();
    const rule = data.rules.find(
      (r) =>
        r.offeringId === order.offeringId && r.locationId === order.locationId,
    );
    if (!rule) throw new PromotionsError(404);
    return request("/api/v1/proposals", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({
        recordId: rule.id,
        fieldId: "order:minimumGuests",
        baseRevision: rule.revision,
        proposedValue: [minimum],
        evidence,
      }),
    });
  }
  return {
    read,
    run,
    propose,
    readMinimums: () =>
      request("/api/v1/search?profile=" + profile + "&q=order%3AminimumGuests"),
  };
}
