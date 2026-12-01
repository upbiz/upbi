// Standalone reference client. It uses its own HTTP reader and interprets the published profile.
interface RecordView {
  id: string;
  type: string;
  revision: number;
  [key: string]: any;
}
export interface SupportOrder {
  offeringId: string;
  locationId: string;
  guestCount: number;
  pickupAt?: string | null;
}
const version = "order.context@1.0.0-rc.1";
export class SupportError extends Error {
  constructor(public status: number) {
    super("Support request failed (" + status + ")");
  }
}
function interpret(
  rules: RecordView[],
  order: SupportOrder,
  hasSelections: boolean,
) {
  const unknown = { eligibility: "unknown", minimum: null, revision: null };
  if (
    !hasSelections ||
    !Number.isSafeInteger(order.guestCount) ||
    order.guestCount < 1
  )
    return unknown;
  const applicable = rules.filter(
    ({ offeringId, locationId }) =>
      offeringId === order.offeringId && locationId === order.locationId,
  );
  if (applicable.length !== 1) return unknown;
  const [record] = applicable;
  if (!Array.isArray(record.minimumGuests)) return unknown;
  if (record.participation === "excluded" && !record.minimumGuests.length)
    return {
      eligibility: "ineligible",
      minimum: null,
      revision: record.revision,
    };
  if (record.participation !== "included") return unknown;
  const counts = new Set<number>(record.minimumGuests);
  if (counts.size !== 1) return unknown;
  const [lowerBound] = counts;
  if (!Number.isSafeInteger(lowerBound) || lowerBound <= 0) return unknown;
  return {
    eligibility: order.guestCount < lowerBound ? "ineligible" : "eligible",
    minimum: lowerBound,
    revision: record.revision,
  };
}
function pickupFor(
  entry: RecordView | undefined,
  instant: string | null | undefined,
) {
  const empty = { mode: "omit", text: null };
  if (
    !entry ||
    entry.condition?.kind !== "beforeLocalTime" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(entry.condition.time) ||
    typeof entry.condition.timeZone !== "string"
  )
    return empty;
  if (
    !instant ||
    !/(Z|[+-]\d\d:\d\d)$/i.test(instant) ||
    !Number.isFinite(Date.parse(instant))
  )
    return { mode: "conditional", text: entry.body };
  try {
    const local = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: entry.condition.timeZone,
    }).format(new Date(instant));
    return local < entry.condition.time
      ? { mode: "apply", text: entry.body }
      : empty;
  } catch {
    return empty;
  }
}
export function support(
  base: string,
  token: string,
  transport: typeof fetch = fetch,
) {
  async function get(path: string) {
    const endpoint = new URL(path, base);
    if (endpoint.origin !== new URL(base).origin) throw new SupportError(400);
    const res = await transport(endpoint, {
      cache: "no-store",
      redirect: "error",
      headers: { Authorization: "Bearer " + token },
    });
    if (!res.ok) throw new SupportError(res.status);
    return res.json();
  }
  async function read() {
    const discovery = await get("/api/v1/discover");
    const pinned = discovery.profiles.find(
      (item: { id: string }) => item.id === version,
    );
    if (!pinned) throw new SupportError(406);
    const data = await get(pinned.readHref);
    if (
      data.profile !== version ||
      data.issuer !== discovery.issuer ||
      data.business?.id !== discovery.businessId
    )
      throw new SupportError(502);
    return data as {
      business: RecordView;
      offerings: RecordView[];
      locations: RecordView[];
      rules: RecordView[];
    };
  }
  async function run(order: SupportOrder) {
    const view = await read();
    const offering = view.offerings.find((r) => r.id === order.offeringId);
    const location = view.locations.find((r) => r.id === order.locationId);
    const decision = interpret(
      view.rules,
      order,
      Boolean(offering && location),
    );
    const related = offering
      ? await get(
          "/api/v1/records/" +
            encodeURIComponent(offering.id) +
            "/related?profile=" +
            encodeURIComponent(version) +
            "&relation=entry%3Aabout&direction=in",
        )
      : { items: [] };
    const matches = related.items.filter(
      (r: RecordView) =>
        r.type === "KnowledgeEntry" &&
        r.condition?.kind === "beforeLocalTime" &&
        r.about?.length === 2 &&
        r.about.includes(order.offeringId) &&
        r.about.includes(order.locationId),
    );
    const pickup = pickupFor(
      decision.eligibility === "eligible" && matches.length === 1
        ? matches[0]
        : undefined,
      order.pickupAt,
    );
    let answer = "Eligibility cannot be determined for this order.";
    if (decision.eligibility === "eligible")
      answer =
        "Yes. " +
        order.guestCount +
        " guests meet the " +
        location?.name +
        " minimum.";
    if (decision.eligibility === "ineligible")
      answer = decision.minimum
        ? "The minimum at " +
          location?.name +
          " is " +
          decision.minimum +
          " guests."
        : "This offering is excluded at " + location?.name + ".";
    return {
      ...decision,
      answer,
      pickup,
      pickupEntries: related.items.filter(
        (r: RecordView) => r.condition?.kind === "beforeLocalTime",
      ).length,
    };
  }
  async function companyAnswer() {
    const { business } = await read();
    const related = await get(
      "/api/v1/topics/customer-contact?profile=" + encodeURIComponent(version),
    );
    const contacts = related.items.filter(
      (r: RecordView) =>
        r.type === "KnowledgeEntry" &&
        r.about?.includes(business.id) &&
        typeof r.body === "string" &&
        r.body.trim(),
    );
    return contacts.length === 1
      ? { known: true, answer: contacts[0].body as string }
      : {
          known: false,
          answer:
            "I don’t have approved contact instructions for this company.",
        };
  }
  return {
    read,
    run,
    companyAnswer,
    readMinimums: () =>
      get(
        "/api/v1/search?q=order%3AminimumGuests&profile=" +
          encodeURIComponent(version),
      ),
  };
}
