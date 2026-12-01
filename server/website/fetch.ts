import { load } from "cheerio/slim";
import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";
import robotsParser from "robots-parser";
import { HttpError } from "../common";
import { extractPage, siteKey } from "./extract";

const refused = (reason: string) =>
  new HttpError(422, "website_unavailable", reason);
export function webUrl(raw: unknown): URL {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 1500)
    throw refused("Enter a public business website.");
  let url: URL;
  try {
    url = new URL(
      /^[a-z][a-z\d+.-]*:/i.test(raw.trim())
        ? raw.trim()
        : "https://" + raw.trim(),
    );
  } catch {
    throw refused("Enter a valid website address.");
  }
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
    !url.hostname.includes(".") ||
    /\.(?:localhost|local|internal|test|invalid|onion)\.?$/i.test(url.hostname)
  )
    throw refused("Use the public domain of the business.");
  url.hash = "";
  for (const name of [...url.searchParams.keys()])
    if (/^(utm_.+|fbclid|gclid|ref)$/i.test(name))
      url.searchParams.delete(name);
  return url;
}
export function publicAddress(address: string) {
  try {
    const a = ipaddr.process(address);
    return (
      a.range() === "unicast" &&
      (a.kind() === "ipv4" ||
        (a as ipaddr.IPv6).match(ipaddr.parse("2000::") as ipaddr.IPv6, 3))
    );
  } catch {
    return false;
  }
}
async function request(url: URL, signal: AbortSignal, limit: number) {
  // Pin the validated DNS answer to the actual socket while keeping the original TLS hostname.
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
    throw refused("The website must resolve to a public address.");
  signal.throwIfAborted();
  const address = addresses.find((a) => a.family === 4) ?? addresses[0];
  const pin: LookupFunction = (_hostname, opts, done) => {
    if (opts.all)
      (done as unknown as (err: null, records: typeof addresses) => void)(
        null,
        [address],
      );
    else done(null, address.address, address.family);
  };
  return new Promise<{
    status: number;
    type: string;
    body: string;
    location?: string;
  }>((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const req = transport.get(
      url,
      {
        lookup: pin,
        agent: false,
        signal,
        headers: {
          "User-Agent": "UPBI/1.0 (business website review)",
          Accept: "text/html, text/plain;q=0.8",
          "Accept-Encoding": "identity",
        },
      },
      (res) => {
        const status = res.statusCode ?? 500;
        if (status < 200 || status >= 300) {
          res.resume();
          resolve({
            status,
            type: "",
            body: "",
            location: res.headers.location,
          });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (buffer: Buffer) => {
          size += buffer.length;
          if (size > limit) {
            req.destroy(refused("The page exceeds the scan size limit."));
            return;
          }
          chunks.push(buffer);
        });
        res.once("error", reject);
        res.once("aborted", () =>
          reject(refused("The website closed the connection.")),
        );
        res.once("end", () =>
          resolve({
            status,
            type: res.headers["content-type"] ?? "",
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.once("error", reject);
  });
}
export async function follow(
  url: URL,
  site: string,
  signal: AbortSignal,
  limit: number,
  guard?: (u: URL) => Promise<void>,
) {
  let target = url;
  for (let n = 0; n < 5; n++) {
    if (siteKey(target) !== site)
      throw refused("The page redirected to a different website.");
    if (guard) await guard(target);
    const res = await request(target, signal, limit);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.location) {
      target = webUrl(new URL(res.location, target).href);
      continue;
    }
    return { ...res, url: target };
  }
  throw refused("The website redirected too many times.");
}
export async function readWebsitePage(
  raw: string,
  home: boolean,
  kind: "page" | "sitemap" = "page",
) {
  const url = webUrl(raw),
    site = siteKey(url),
    signal = AbortSignal.timeout(12500);
  const sitemapUrls = new Set<string>();
  const policies = new Map<string, ReturnType<typeof robotsParser>>();
  async function checkRobots(page: URL) {
    let policy = policies.get(page.origin);
    if (!policy) {
      const robots = new URL("/robots.txt", page),
        res = await follow(robots, site, signal, 512_000);
      if (
        res.status === 401 ||
        res.status === 403 ||
        res.status === 429 ||
        res.status >= 500
      )
        throw refused(
          "The website did not allow a scan. You can retry or enter a fact manually.",
        );
      policy = robotsParser(robots.href, res.status === 200 ? res.body : "");
      if (home) for (const u of policy.getSitemaps()) sitemapUrls.add(u);
      policies.set(page.origin, policy);
    }
    if (policy.isAllowed(page.href, "UPBI") === false)
      throw refused("The website’s robots.txt excludes this page.");
  }
  try {
    const page = await follow(url, site, signal, 1_500_000, checkRobots);
    if (page.status < 200 || page.status >= 300)
      throw refused("The website returned HTTP " + page.status + ".");
    if (kind === "sitemap") {
      const $ = load(page.body, { xmlMode: true });
      const index = $("sitemapindex").length > 0;
      if (!index && !$("urlset").length)
        throw refused("This address did not return a sitemap.");
      const links = $(index ? "sitemap > loc" : "url > loc")
        .map((_, el) => ({
          url: $(el).text().trim(),
          label: "Sitemap entry",
          kind: index ? ("sitemap" as const) : ("page" as const),
        }))
        .get();
      return {
        url: page.url.href,
        title: "Sitemap",
        excerpt: "Public sitemap",
        candidates: [],
        links,
      };
    }
    if (!/^(text\/html|application\/xhtml\+xml)\b/i.test(page.type))
      throw refused("This address did not return an HTML page.");
    const found = extractPage(page.body, page.url, home);
    if (home && !sitemapUrls.size)
      sitemapUrls.add(new URL("/sitemap.xml", page.url).href);
    for (const url of sitemapUrls)
      found.links.push({ url, label: "Sitemap", kind: "sitemap" });
    return found;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw refused(
      signal.aborted
        ? "The website took too long to respond."
        : "The website could not be reached.",
    );
  }
}
