import { getJson } from "../http";
import { memoized } from "../request-memo";

interface DohAnswer {
  name?: string;
  type?: number;
  data?: string;
}

export interface DohResponse {
  Status?: number;
  /** Authenticated Data — set when the resolver validated DNSSEC. */
  AD?: boolean;
  Answer?: DohAnswer[];
}

/** The record types this app asks for, with the number each has on the wire. */
const TYPE_NUMBERS = {
  A: 1,
  NS: 2,
  CNAME: 5,
  SOA: 6,
  PTR: 12,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  CAA: 257,
} as const;

export type RecordType = keyof typeof TYPE_NUMBERS;

/** DoH JSON (application/dns-json) resolvers, by id. Both reliably support
 *  GET-with-JSON; Quad9's JSON endpoint is omitted because it is not reachable
 *  for server-side JSON DoH (the :5053 endpoint hangs). Two resolvers are still
 *  enough to detect GeoDNS / split-horizon / poisoning disagreement. */
export const RESOLVERS: Record<string, string> = {
  cloudflare: "https://cloudflare-dns.com/dns-query",
  google: "https://dns.google/resolve",
};

/**
 * Unfiltered JSON-DoH resolvers for A-record consensus. These do NOT run a
 * malicious-domain blocklist, so disagreement here means GeoDNS / CDN rotation
 * / split-horizon / poisoning, not "a security resolver refused to answer."
 * Membership is verified server-side (must return valid application/dns-json,
 * not hang, and not sinkhole a live malware-test domain); endpoints that fail
 * verification are dropped with a note.
 *
 * Verified 2026-07-06 (server-side probe, GET ?name=…&type=A):
 * - cloudflare, google, adguard(unfiltered): return application/dns-json.
 * - dns0.eu: dropped — no JSON endpoint at the apex (wireformat only), request
 *   hangs to timeout.
 * - quad9 unsecured (9.9.9.10:5053): dropped — JSON endpoint hangs, same as the
 *   secured :5053 note above.
 *
 * Verified 2026-09-06 (same probe, plus resolving internetbadguys.com — a live
 * malware-test domain most security resolvers sinkhole — to confirm each
 * candidate is genuinely unfiltered rather than just JSON-capable):
 * - rethinkdns (basic.rethinkdns.com), dns.sb (doh.dns.sb): both return
 *   application/dns-json, resolve internetbadguys.com to its real IP (not
 *   sinkholed), respond in well under a second, and return Status 3 for a
 *   name that does not exist.
 * - tiarap.org (doh.tiarap.org): dropped — returns application/dns-json and
 *   is fast, but sinkholes internetbadguys.com to 0.0.0.0. It filters, so it
 *   would read a blocked malicious domain as "GeoDNS disagreement," exactly
 *   the failure mode this pool exists to avoid.
 * - dns.nextdns.io (bare anycast, no profile id): resolved
 *   internetbadguys.com untouched in this probe, but NextDNS's whole product
 *   is configurable filtering — trusting an unauthenticated default profile
 *   to stay unfiltered indefinitely is a weaker guarantee than the other four
 *   resolvers here provide by design. Left out.
 */
export const UNFILTERED_RESOLVERS: Record<string, string> = {
  cloudflare: "https://cloudflare-dns.com/dns-query",
  google: "https://dns.google/resolve",
  adguard: "https://dns-unfiltered.adguard.com/resolve",
  rethinkdns: "https://basic.rethinkdns.com/dns-query",
  "dns.sb": "https://doh.dns.sb/dns-query",
};

/** The resolver replied, but not with an answer: SERVFAIL, REFUSED, HTTP 5xx. */
export class DnsFailure extends Error {
  constructor(reason: string) {
    super(`DNS lookup failed (${reason})`);
  }
}

/** For a record the caller can do without: a DnsFailure becomes null, while a
 *  timeout or a network error still throws. */
export async function orNull<T>(query: Promise<T>): Promise<T | null> {
  try {
    return await query;
  } catch (err) {
    if (err instanceof DnsFailure) return null;
    throw err;
  }
}

const NOERROR = 0;
const SERVFAIL = 2;
const NXDOMAIN = 3;

/**
 * Query one resolver. `dnssec: true` sets the DO bit so the AD flag is meaningful.
 *
 * `Answer` comes back holding only records of the type asked for. The wire
 * answer also carries the CNAME chain of an aliased name and, with the DO bit,
 * DNSSEC signatures; let through, a CNAME reads as a mail host or an IP.
 *
 * NXDOMAIN is an answer. Any other failure throws DnsFailure, because an empty
 * result would state "no such record" when nobody actually said so.
 */
export async function dohQuery(
  resolver: string,
  name: string,
  type: RecordType,
  signal: AbortSignal,
  dnssec = false,
): Promise<DohResponse> {
  const url =
    `${resolver}?name=${encodeURIComponent(name)}&type=${type}` +
    (dnssec ? "&do=1" : "");
  // Shared within a search: several sources ask the same resolver the same
  // question, see request-memo.ts.
  return memoized(url, signal, async (s) => {
    const { ok, status, data } = await getJson<DohResponse>(url, s, {
      Accept: "application/dns-json",
    });
    if (!ok || !data) throw new DnsFailure(`HTTP ${status}`);
    if (data.Status === SERVFAIL) throw new DnsFailure("SERVFAIL");
    if (data.Status !== NOERROR && data.Status !== NXDOMAIN) {
      throw new DnsFailure(`status ${data.Status}`);
    }
    if (!data.Answer) return data;
    return { ...data, Answer: data.Answer.filter((a) => a.type === TYPE_NUMBERS[type]) };
  });
}

/** Flatten answer `data` values, stripping the trailing dot. */
export function answers(res: DohResponse | null): string[] {
  return (res?.Answer ?? [])
    .map((a) => a.data?.replace(/\.$/, ""))
    .filter((d): d is string => Boolean(d));
}

/** The current A records for `name`, via a single Cloudflare DoH lookup.
 *  Deliberately not the multi-resolver consensus dnsSource/dnsGeoSource run:
 *  for a source that just needs *an* IP currently serving the name to probe
 *  (a TLS handshake, an FCrDNS check, an RPKI lookup), one fast lookup is
 *  enough and voting across resolvers would only add latency for no benefit. */
export async function resolveA(name: string, signal: AbortSignal): Promise<string[]> {
  // DO bit set to match dnsSource's consensus query, so the two share one
  // request.
  return answers(await dohQuery(RESOLVERS.cloudflare, name, "A", signal, true));
}
