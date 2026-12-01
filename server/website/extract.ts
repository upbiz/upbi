import { load } from "cheerio/slim";

export type Candidate = {
  key: string;
  kind: "Company" | "Offering" | "Location" | "Fact";
  label: string;
  value: string;
  excerpt: string;
};
export type WebsitePage = {
  url: string;
  title: string;
  excerpt: string;
  candidates: Candidate[];
  links: { url: string; label: string }[];
};
export const compact = (s: unknown, max = 260) =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "";
const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .slice(0, 140);
export function siteKey(url: URL) {
  return url.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

export function extractPage(
  html: string,
  url: URL,
  home: boolean,
): WebsitePage {
  const $ = load(html),
    candidates: Candidate[] = [];
  const meta = (name: string) =>
    compact(
      $('meta[property="' + name + '"],meta[name="' + name + '"]')
        .first()
        .attr("content"),
      600,
    );
  const title =
    compact($("title").first().text(), 110) ||
    compact($("h1").first().text(), 110) ||
    url.hostname;
  const add = (
    key: string,
    kind: Candidate["kind"],
    label: string,
    raw: unknown,
    excerpt?: string,
  ) => {
    const value = compact(raw, kind === "Fact" ? 560 : 160);
    if (
      value &&
      candidates.length < 18 &&
      !candidates.some((c) => c.key === key && c.value === value)
    )
      candidates.push({
        key,
        kind,
        label,
        value,
        excerpt: compact(excerpt ?? value, 1100),
      });
  };
  const locationTypes = new Set([
    "Place",
    "Store",
    "Restaurant",
    "CafeOrCoffeeShop",
    "Bakery",
    "LocalBusiness",
    "LodgingBusiness",
    "MedicalBusiness",
    "ProfessionalService",
  ]);
  function structured(obj: unknown, depth = 0) {
    if (depth > 8 || !obj || typeof obj !== "object" || candidates.length >= 18)
      return;
    if (Array.isArray(obj)) {
      for (const row of obj.slice(0, 40)) structured(row, depth + 1);
      return;
    }
    const o = obj as Record<string, any>,
      types = (Array.isArray(o["@type"]) ? o["@type"] : [o["@type"]]).map((t) =>
        String(t).replace(/^https?:\/\/schema\.org\//, ""),
      );
    const name = compact(o.name, 145),
      ref = compact(o["@id"], 190);
    if (
      name &&
      types.some((t) =>
        [
          "Product",
          "Service",
          "MenuItem",
          "Course",
          "SoftwareApplication",
        ].includes(t),
      )
    )
      add("offering:" + slug(ref || name), "Offering", "Offering", name);
    if (
      name &&
      home &&
      types.some((t) => t === "Organization" || locationTypes.has(t))
    )
      add("company", "Company", "Company name", name);
    if (types.some((t) => locationTypes.has(t)) && o.address) {
      const a = o.address;
      const address =
        typeof a === "string"
          ? a
          : [a.streetAddress, a.addressLocality, a.addressRegion, a.postalCode]
              .filter(Boolean)
              .join(", ");
      if (address)
        add(
          "place:" + slug(ref || name || address),
          "Location",
          "Location",
          name ? name + " · " + address : address,
        );
    }
    for (const key of [
      "@graph",
      "mainEntity",
      "itemListElement",
      "item",
      "itemOffered",
      "offers",
      "hasOfferCatalog",
      "location",
      "department",
      "makesOffer",
    ])
      if (o[key]) structured(o[key], depth + 1);
  }
  $('script[type="application/ld+json"]')
    .slice(0, 18)
    .each((_, el) => {
      try {
        structured(JSON.parse($(el).text()));
      } catch {
        /* Ignore malformed source markup. */
      }
    });
  if (home && !candidates.some((c) => c.key === "company")) {
    const name =
      meta("og:site_name") || compact(title.split(/\s+[|–—]\s+/)[0], 110);
    add("company", "Company", "Company name", name);
  }
  const description = meta("description") || meta("og:description");
  const passage = compact(
    $("main p,article p,p")
      .filter((_, el) => compact($(el).text()).length > 35)
      .first()
      .text(),
    480,
  );
  if (home && (description || passage))
    add("overview", "Fact", "Company overview", description || passage);
  $("address")
    .slice(0, 2)
    .each((_, el) => {
      const address = compact($(el).text(), 160);
      if (address && /\d/.test(address) && !/@/.test(address))
        add("address:" + slug(address), "Location", "Address", address);
    });
  const links = new Map<string, { url: string; label: string; rank: number }>();
  $("a[href]").each((_, el) => {
    const raw = $(el).attr("href") ?? "",
      label = compact($(el).text() || $(el).attr("aria-label"), 80);
    if (
      !label ||
      raw.startsWith("#") ||
      !/^([/.]|https?:|[\w-]+(?:\/|$))/i.test(raw)
    )
      return;
    let next: URL;
    try {
      next = new URL(raw, url);
    } catch {
      return;
    }
    if (
      !["http:", "https:"].includes(next.protocol) ||
      siteKey(next) !== siteKey(url) ||
      next.username ||
      next.password ||
      next.port ||
      next.search
    )
      return;
    next.hash = "";
    if (
      next.pathname === "/" ||
      next.href === url.href ||
      /\.(?:pdf|jpe?g|png|zip|svg|webp|xml)$/i.test(next.pathname)
    )
      return;
    const name = label + " " + next.pathname;
    const rank = [
      /\b(services?|offerings?|products?|menus?|catering)\b/i,
      /\b(locations?|visit|contact)\b/i,
      /\b(about|company|our story)\b/i,
    ].findIndex((re) => re.test(name));
    if (rank >= 0 && !links.has(next.href))
      links.set(next.href, { url: next.href, label, rank });
    if (/^(?:contact(?: us)?|contact support|get in touch)$/i.test(label))
      add(
        "contact",
        "Fact",
        "Customer contact",
        "Visit " + next.href + " to contact " + siteKey(url) + ".",
        label + " → " + next.href,
      );
  });
  return {
    url: url.href,
    title,
    excerpt: description || passage || title,
    candidates,
    links: [...links.values()]
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 3)
      .map(({ url, label }) => ({ url, label })),
  };
}
