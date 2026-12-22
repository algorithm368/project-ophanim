import { parseIP, type ParsedIP } from "@/lib/ip";
import { parseDomain } from "@/lib/domain";
import { parseHash } from "@/lib/hash";
import { looksLikeUrl, parseUrl } from "@/lib/url";

export type IOCType = "ip" | "domain" | "hash" | "url";

/** The kinds passive mode looks up. A URL is detected, but it is only ever
 *  scanned, on `/scan/<url>`: a URL's reputation is the reputation of its host,
 *  which the domain and IP lookups already answer. */
export type LookupType = Exclude<IOCType, "url">;

const OPENING = new Set("\"'`<“‘ ");
const CLOSING = new Set("\"'`>”’,; ");

/** Drop what a paste drags along around an indicator: quotes, code ticks, the
 *  angle brackets of a mail client, and the comma or semicolon of a list. */
function unwrap(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && OPENING.has(value[start])) start++;
  while (end > start && CLOSING.has(value[end - 1])) end--;
  return value.slice(start, end);
}

/** `1.2.3.4:8080` as the address alone. Only for reading a reputation, which
 *  belongs to the address: a scan of it would visit a different service. */
export function withoutPort(value: string): string {
  return value.replace(/^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/, "$1");
}

/**
 * Undo the common "defang" conventions analysts use so an IOC isn't clickable
 * when shared in tickets, chat, or email: e.g. `evil[.]com`, `185.220.101[.]1`,
 * `hxxps://bad[.]site`, `mail[at]evil[dot]com`. We refang pasted input back to
 * its real form so it still resolves to a checkable indicator, without the
 * quotes or list punctuation around it. A clean value passes through untouched.
 */
export function refangIOC(input: string): string {
  const value = unwrap(input.trim());
  if (!value) return value;
  return value
    // hxxp / hXXps -> http / https (the trailing "s" is preserved).
    .replace(/h[xt]{2}p/gi, "http")
    // Bracketed / parenthesized / worded dot separators -> "."
    .replace(/[[({]\s*(?:\.|dot|punto)\s*[\])}]/gi, ".")
    .replace(/(?<!\s)\s+dot\s+/gi, ".")
    // Escaped dots from some CSV / log exports.
    .replaceAll(String.raw`\.`, ".")
    // Defanged scheme + "@" separators.
    .replace(/[[({]\s*:\s*[\])}]/g, ":")
    .replace(/[[({]\s*(?:\/\/)\s*[\])}]/g, "//")
    .replace(/[[({]\s*(?:@|at)\s*[\])}]/gi, "@")
    .trim();
}

/**
 * Best-effort guess at which kind of IOC a string is, so the UI can pick the
 * right checker without the user choosing. Input is refanged first, then matched
 * against the three non-overlapping shapes: a hash is bare hex (no dots), an
 * IPv4 is dotted decimals, and a domain needs a dotted label with an alphabetic
 * TLD (parseDomain rejects IP literals), so the order here only resolves which
 * parser claims it, not genuine ambiguity.
 */
export function detectIOC(input: string): IOCType | null {
  const value = refangIOC(input);
  if (!value) return null;
  if (parseHash(value)) return "hash";
  // Before ip and domain: parseDomain accepts URL-shaped input and strips the
  // scheme, path and query, so a URL tested later silently becomes its host and
  // the part carrying the phishing verdict is thrown away.
  if (looksLikeUrl(value) && parseUrl(value)) return "url";
  if (parseIP(value)) return "ip";
  if (parseDomain(value)) return "domain";
  return null;
}

/**
 * The canonical IOC encoded in a `/check/<ioc>` permalink path, or null for any
 * other path (e.g. the home "/"). Used to re-sync the checker view to the URL on
 * browser Back/Forward. The segment is URL-decoded so it matches the key the
 * lookup cached the result under, and a stray trailing slash is tolerated.
 */
export function iocFromPath(pathname: string): string | null {
  const match = /^\/check\/(.+?)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]);
    return decoded.trim() ? decoded : null;
  } catch {
    // Malformed percent-encoding — treat as "no indicator".
    return null;
  }
}

/**
 * Pull every distinct, routable IP (v4 or v6) out of a free-form blob — the
 * input the bulk-geolocation path receives. Tokens split on whitespace,
 * commas, and semicolons; each is refanged then parsed. Private/reserved/
 * non-IP tokens are dropped, results are deduped by canonical form, and the
 * count is capped (ip-api's batch limit). Order of first appearance is kept.
 */
export function extractIps(input: string, cap = 100): ParsedIP[] {
  const out: ParsedIP[] = [];
  const seen = new Set<string>();
  for (const token of input.split(/[\s,;]+/)) {
    if (!token) continue;
    const parsed = parseIP(withoutPort(refangIOC(token)));
    if (!parsed || parsed.isPrivate || parsed.isReserved) continue;
    if (seen.has(parsed.ip)) continue;
    seen.add(parsed.ip);
    out.push(parsed);
    if (out.length >= cap) break;
  }
  return out;
}
