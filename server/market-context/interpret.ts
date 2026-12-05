// Interpret one description in a declared scope. Unrecognized clauses stay in the source.
export const method = "upbi.market-rules@1";
export type Range = {
  dimension: "locationCount" | "employeeCount";
  min?: number;
  max?: number;
};
export type Candidate = {
  term: string;
  value: string | Range;
  strength: string;
  certainty: string;
};
const numbers: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const families: [RegExp, string][] = [
  [/^(?:we provide|our service is) (.+)$/i, "offering.service"],
  [/^we offer (.+)$/i, "offering.capability"],
  [/^(?:we (?:sell|make)|our product is) (.+)$/i, "offering.product"],
  [/^we (?:can perform|are capable of) (.+)$/i, "offering.capability"],
  [
    /^(?:we (?:serve|work with)|our customers include) (.+)$/i,
    "audience.reported",
  ],
  [
    /^(?:we (?:want to reach|aim to reach|target)|our ideal (?:customers|clients) are) (.+)$/i,
    "audience.desired",
  ],
  [/^(?:we have served|we previously served) (.+)$/i, "audience.historical"],
  [/^our customers operate in (.+)$/i, "industry.served"],
  [/^our desired customer sector is (.+)$/i, "industry.desired"],
  [/^(?:we operate in the (.+?) (?:industry|sector))$/i, "industry.operates"],
  [/^(?:our (?:office|premises) (?:is|are) in) (.+)$/i, "location.premises"],
  [
    /^(?:we (?:currently deliver|currently operate) in) (.+)$/i,
    "market.served",
  ],
  [
    /^(?:we can (?:deliver|operate|serve) (?:in|across)) (.+)$/i,
    "market.capable",
  ],
  [
    /^(?:we (?:intend|plan) to (?:deliver|operate|expand) in) (.+)$/i,
    "market.intended",
  ],
  [/^(?:we prefer to (?:deliver|work) in) (.+)$/i, "market.preference"],
  [/^(?:we exclude (?:work in|markets in)) (.+)$/i, "market.preference"],
  [
    /^(?:we (?:exclude|do not offer|don't offer|do not perform)|we rule out) (.+)$/i,
    "offering.exclusion",
  ],
  [/^our customers (?:report|struggle with) (.+)$/i, "customer.problem"],
  [/^we (?:solve|help customers with) (.+)$/i, "offering.outcome"],
  [/^our customers (?:achieve|gain) (.+)$/i, "offering.outcome"],
  [/^the (?:buyer|purchaser|user|beneficiary) is (.+)$/i, "audience.role"],
  [/^we have observed (.+?) among our customers$/i, "audience.observed"],
  [/^our ideal organizations are (.+)$/i, "audience.organization"],
  [/^our ideal households are (.+)$/i, "audience.consumer"],
  [/^we deliver (remotely|on-site|by pickup)$/i, "delivery.mode"],
  [/^we require (.+)$/i, "audience.preference"],
  [/^(?:we prefer|our preference is) (.+)$/i, "audience.preference"],
];
export function interpret(text: string): Candidate[] {
  const facts: Candidate[] = [];
  function add(
    term: string,
    value: string | Range,
    strength = "unspecified",
    certainty = "explicit",
  ) {
    facts.push({ term, value, strength, certainty });
  }
  for (const original of text.split(/(?:[.!?]+(?:\s+|$)|[;\n]+)/u)) {
    const line = original.trim().replace(/[.!?]+$/u, "");
    if (
      !line ||
      /\b(?:might|perhaps|possibly|used to want|no longer)\b/i.test(line)
    )
      continue;
    const constraint = line.match(
      /^we (?:only work|work only) (on-site|remotely) in (.+)$/i,
    );
    if (constraint) {
      add("delivery.mode", constraint[1], "required");
      add("market.capable", constraint[2], "required");
      continue;
    }
    const territory = line.match(
      /^we deliver (.+?) to (.+?) (?:on|along) (.+)$/i,
    );
    if (territory) {
      add("offering.product", territory[1]);
      add("audience.reported", territory[2]);
      add("market.served", territory[3]);
      continue;
    }
    const pickup = line.match(/^(.+?) (?:are|is) pickup only$/i);
    if (pickup) {
      add("offering.product", pickup[1]);
      add("delivery.mode", "pickup", "required");
      continue;
    }
    const referral = line.match(
      /^we (?:prefer|welcome|seek|want) (?:incoming |inbound )?referrals from (.+?)(?: when (.+))?$/i,
    );
    if (referral) {
      add("referral.direction", "receive", "preferred");
      add("partner.class", referral[1], "preferred");
      if (referral[2]) add("referral.trigger", referral[2]);
      continue;
    }
    const send = line.match(/^we (?:send|refer) (.+?) to (.+)$/i);
    if (send) {
      add("referral.direction", "send");
      add("referral.trigger", send[1]);
      add("partner.class", send[2]);
      continue;
    }
    const size = line.match(
      /^we (prefer|require) (.+?) with (up to|at least) (\d+|one|two|three|four|five|six|seven|eight|nine|ten) (locations?|sites?|employees?)$/i,
    );
    if (size) {
      const n = numbers[size[4].toLowerCase()] ?? Number(size[4]);
      if (!Number.isSafeInteger(n)) continue;
      const force =
        size[1].toLowerCase() === "prefer" ? "preferred" : "required";
      add("audience.preference", size[2], force);
      add(
        "audience.size",
        {
          dimension: /^employee/i.test(size[5])
            ? "employeeCount"
            : "locationCount",
          [size[3].toLowerCase() === "up to" ? "max" : "min"]: n,
        },
        force,
      );
      continue;
    }
    for (const [pattern, term] of families) {
      const match = line.match(pattern);
      if (
        !match ||
        (/^(?:audience\.reported|audience\.historical|market\.served)$/.test(
          term,
        ) &&
          /\b(?:wish|want|hope|plan|aim|intend|potential|prospective|will|would|could|if)\b/i.test(
            match[1],
          )) ||
        /\b(?:might|possibly|except|unless|rather than|instead of|but|not)\b/i.test(
          match[1],
        )
      )
        continue;
      const strength = /^we (?:exclude|do not|don't|rule out)/i.test(line)
        ? "excluded"
        : /^we require/i.test(line)
          ? "required"
          : /^we prefer|^our preference/i.test(line)
            ? "preferred"
            : "unspecified";
      add(term, term === "audience.role" ? line : match[1], strength);
      break;
    }
  }
  return facts;
}
