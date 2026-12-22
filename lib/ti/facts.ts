/**
 * What an indicator is, in a few plain lines another tool can repeat.
 *
 * Themis puts these lines in the prompt that writes a customer report, and
 * the report may say them in plain words but must never name where they came
 * from. So a fact here names no source, feed, vendor, score, confidence or
 * engine count: only what the indicator is, where it lives and what it has
 * been seen doing. The source-specific reading stays inside Ophanim, so
 * Themis never depends on the shape of a source's details.
 *
 * Pure, and computed when a result is sent rather than stored, so a cached
 * result gets the same facts as a fresh one.
 */
import type {
  CheckResult,
  DomainCheckResult,
  HashCheckResult,
  SourceResult,
} from "./types";

/** At most this many lines per indicator: a prompt line, not a report. */
const MAX_FACTS = 8;
/** At most this many items in one listed fact, such as report reasons. */
const MAX_ITEMS = 5;

/** A source that answered, by id. */
function answered(
  sources: SourceResult[],
  id: string,
): SourceResult | undefined {
  return sources.find((s) => s.source.id === id && s.status === "ok");
}

function list(items: Iterable<string | undefined>): string[] {
  const seen = new Map<string, string>();
  for (const raw of items) {
    const item = raw?.trim();
    if (item && !seen.has(item.toLowerCase()))
      seen.set(item.toLowerCase(), item);
  }
  return [...seen.values()];
}

const joined = (items: string[]): string =>
  items.slice(0, MAX_ITEMS).join(", ");

/** "2026-12-20" from an ISO time, or undefined. */
function day(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time)
    ? undefined
    : new Date(time).toISOString().slice(0, 10);
}

/** "3 days", "5 months", "27 years": how long ago, said roughly. */
export function roughAge(days: number): string {
  const n = (v: number, unit: string) => `${v} ${unit}${v === 1 ? "" : "s"}`;
  if (days < 60) return n(Math.max(0, Math.round(days)), "day");
  if (days < 730) return n(Math.round(days / 30), "month");
  return n(Math.round(days / 365), "year");
}

/**
 * Category words that say nothing a reader could use, or that only restate
 * the verdict: dropped from the listed reasons.
 */
const EMPTY_CATEGORIES = new Set([
  "malicious",
  "malware",
  "suspicious",
  "harmless",
  "clean",
  "unknown",
  "undetected",
  "blacklist",
  "blocklist",
  "reputation",
]);

/**
 * Feed and list names some sources put among their categories. With every
 * source's own name and id, a category that contains one is dropped, so no
 * fact can name where it came from.
 */
const FEED_NAMES = [
  "spamhaus",
  "surbl",
  "barracuda",
  "spamcop",
  "dronebl",
  "et-open",
  "emerging threats",
  "abuse.ch",
  "nsrl",
  "blocklist.de",
  "ipsum",
];

function namesSource(category: string, sources: SourceResult[]): boolean {
  const c = category.toLowerCase();
  return (
    FEED_NAMES.some((n) => c.includes(n)) ||
    sources.some(
      (s) =>
        c.includes(s.source.id.toLowerCase()) ||
        c.includes(s.source.name.toLowerCase()),
    )
  );
}

/**
 * What the sources that flagged the indicator say it was seen doing. Only the
 * sources in `from` are read: their categories describe the activity, where
 * others' are list names or a vendor's own detection labels.
 */
function flaggedFor(
  sources: SourceResult[],
  from: readonly string[],
): string[] {
  return list(
    sources
      .filter(
        (s) => s.status === "ok" && s.malicious && from.includes(s.source.id),
      )
      .flatMap((s) => s.categories ?? [])
      .filter((c) => !EMPTY_CATEGORIES.has(c.toLowerCase()))
      .filter((c) => !namesSource(c, sources))
      .map((c) => c.replaceAll("_", " ")),
  );
}

const IP_ACTIVITY = [
  "threatfox",
  "feodo",
  "shodan-internetdb",
  "greynoise",
  "et-open",
  "spamhaus-drop",
  "censys",
];
const DOMAIN_ACTIVITY = [
  "openphish",
  "safebrowsing",
  "spamhaus-dbl",
  "threatfox",
  "urlhaus",
  "quad9",
  "rdap",
];
const HASH_ACTIVITY = [
  "malwarebazaar",
  "threatfox",
  "triage",
  "hybrid-analysis",
  "urlhaus",
  "virustotal",
];

function where(country?: string, network?: string): string | undefined {
  if (country && network) return `${country}, on ${network}`;
  return country ?? network;
}

/** Where an IP is: country and network. */
function ipPlace(result: CheckResult): string[] {
  const geo = result.geoResolution;
  const country = geo?.country?.value ?? result.geo?.country;
  const asn = geo?.asn?.value ?? result.geo?.asn;
  const org =
    geo?.asnOrg?.value ??
    geo?.isp?.value ??
    result.geo?.asnOrg ??
    result.geo?.isp;
  const network =
    asn && org && !asn.includes(org) ? `${asn} ${org}` : (asn ?? org);
  const located = where(country, network);
  return located ? [`Located in ${located}`] : [];
}

/** What kind of host an IP is: Tor, a research scanner, cloud, VPN. */
function ipKind(result: CheckResult): string[] {
  const { sources } = result;
  const facts: string[] = [];
  const tor = answered(sources, "tor-project")?.categories ?? [];
  if (tor.includes("tor-exit")) facts.push("A Tor exit node");
  else if (tor.includes("tor")) facts.push("A Tor relay");
  const operator = answered(sources, "scanner-id")?.details?.operator;
  if (typeof operator === "string")
    facts.push(`An internet research scanner run by ${operator}`);
  const cloud = answered(sources, "cloud-range")?.details;
  const flags = result.geoResolution?.flags;
  if (typeof cloud?.provider === "string") {
    const service = typeof cloud.service === "string" ? cloud.service : "";
    facts.push(`Hosted on ${cloud.provider}${service ? ` (${service})` : ""}`);
  } else if (flags?.isProxy) facts.push("A VPN or proxy address");
  else if (flags?.isHosting) facts.push("A hosting or data center address");
  else if (flags?.isMobile) facts.push("A mobile network address");
  return facts;
}

/** What an IP has been reported for, and when last. */
function ipActivity(sources: SourceResult[]): string[] {
  const abuse = answered(sources, "abuseipdb");
  const reported =
    (abuse?.details?.reportCategories as { name: string }[] | undefined) ?? [];
  const reasons = list([
    ...reported.map((c) => c.name),
    ...flaggedFor(sources, IP_ACTIVITY),
  ]).filter((r) => !["tor", "tor-exit", "tor-relay"].includes(r.toLowerCase()));
  if (!reasons.length) return [];
  const last = day(
    abuse?.lastSeen ?? sources.find((s) => s.malicious && s.lastSeen)?.lastSeen,
  );
  return [`Reported for ${joined(reasons)}${last ? `, last on ${last}` : ""}`];
}

/** What an IP exposes: open ports and known vulnerabilities. */
function ipExposure(sources: SourceResult[]): string[] {
  const details = answered(sources, "shodan-internetdb")?.details;
  const ports = (details?.ports as number[] | undefined) ?? [];
  const vulns = (details?.vulns as string[] | undefined) ?? [];
  const facts: string[] = [];
  if (ports.length) facts.push(`Open ports ${joined(ports.map(String))}`);
  if (vulns.length) {
    const more = vulns.length > MAX_ITEMS ? " and more" : "";
    facts.push(`Known vulnerabilities ${joined(vulns)}${more}`);
  }
  return facts;
}

export function ipFacts(result: CheckResult): string[] {
  return [
    ...ipPlace(result),
    ...ipKind(result),
    ...ipActivity(result.sources),
    ...ipExposure(result.sources),
  ].slice(0, MAX_FACTS);
}

export function domainFacts(result: DomainCheckResult): string[] {
  const facts: string[] = [];
  const ctx = result.context;
  if (ctx?.nxdomain)
    facts.push("Does not resolve: the name does not exist in DNS");
  const categories = list(ctx?.categories ?? []);
  if (categories.length) facts.push(`Categorized as ${joined(categories)}`);
  if (typeof ctx?.ageDays === "number") {
    const registered = `Registered ${roughAge(ctx.ageDays)} ago`;
    facts.push(
      ctx.registrar ? `${registered} through ${ctx.registrar}` : registered,
    );
  } else if (ctx?.registrar) facts.push(`Registered through ${ctx.registrar}`);
  const geo = result.geoResolution;
  const hosted = where(
    geo?.country?.value,
    geo?.asnOrg?.value ?? geo?.isp?.value,
  );
  if (hosted) facts.push(`Hosted in ${hosted}`);
  const reasons = flaggedFor(result.sources, DOMAIN_ACTIVITY);
  if (reasons.length) facts.push(`Listed for ${joined(reasons)}`);
  return facts.slice(0, MAX_FACTS);
}

export function hashFacts(result: HashCheckResult): string[] {
  const facts: string[] = [];
  const ctx = result.context;
  const known = answered(result.sources, "hashlookup");
  // A miss answers ok too, but with no details.
  if (known && !known.malicious && known.details)
    facts.push(
      "A known legitimate file, listed in a database of known software",
    );
  const family = list([ctx?.malwareFamily, ctx?.threatLabel]);
  if (family.length) facts.push(`Identified as ${joined(family)}`);
  const names = list([ctx?.fileName, ...(ctx?.fileNames ?? [])]);
  if (names.length) facts.push(`Known as ${joined(names)}`);
  const type = ctx?.fileType ?? ctx?.magic;
  const size =
    typeof ctx?.fileSize === "number" ? `${ctx.fileSize} bytes` : undefined;
  const kind = list([type, size]);
  if (kind.length) facts.push(`File type ${kind.join(", ")}`);
  const first = day(ctx?.firstSeen);
  const last = day(ctx?.lastSeen);
  if (first && last && first !== last)
    facts.push(`First seen ${first}, last seen ${last}`);
  else if (first) facts.push(`First seen ${first}`);
  const reasons = flaggedFor(result.sources, HASH_ACTIVITY).filter(
    (r) => !family.some((f) => f.toLowerCase() === r.toLowerCase()),
  );
  if (reasons.length) facts.push(`Tagged ${joined(reasons)}`);
  return facts.slice(0, MAX_FACTS);
}
