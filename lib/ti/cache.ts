import { Redis } from "@upstash/redis";
import type { LookupType } from "@/lib/ioc";
import type {
  AnyCheckResult,
  CheckResult,
  DomainCheckResult,
  HashCheckResult,
} from "./types";
import type { ActiveScanBatch } from "./url/active/types";

/**
 * Bump when a stored result's *shape or meaning* changes, so entries written by
 * the previous code are missed rather than rendered under the new reading. v2:
 * geo coordinates became a cluster vote, which repurposed
 * `geoResolution.coordinates.alternatives` from "every point, when scattered" to
 * "the losing clusters". A v1 entry read as v2 reports every provider as an
 * outlier. Entries under the old prefix are simply left to their TTL.
 */
const SCHEMA_VERSION = "v2:";

const KEY_PREFIX = `ti:ip:${SCHEMA_VERSION}`;
const DOMAIN_KEY_PREFIX = "ti:domain:";
const HASH_KEY_PREFIX = "ti:hash:";
// URL entries are versioned from the start, since the layered envelope is new
// and its shape is the thing most likely to move.
// The active lane keys separately from the passive result on purpose: a scan
// arrives after the fact and must not rewrite a verdict already cached or
// already written to the history timeline.
// v2: each form records whether the password field is inside it. A v1 entry
// lacks that, so its off-site password form would read as harmless.
const SCAN_KEY_PREFIX = "ti:urlscan:v2:";
// GreyNoise's identification (is this a known scanner, is it Shodan/Censys/
// etc.) is stable in a way a risk score is not, so it outlives the result
// cache: the free API's daily quota otherwise means a rate-limited day flips
// an address that was "scanner" that morning to "brute force" that afternoon,
// off the same abuse reports filed by the people it scanned (#37).
const GREYNOISE_ID_KEY_PREFIX = "ti:greynoise-id:v1:";
const GREYNOISE_ID_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60; // 1 week
/** How long a result with a hole in it is kept. An hour covers repeat views
 *  while someone works a case without paying for the fan-out each time. */
const PARTIAL_TTL_SECONDS = 60 * 60;

function ttlSeconds(): number {
  const raw = Number(process.env.TI_CACHE_TTL_SECONDS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_TTL_SECONDS;
}

/**
 * How long to keep a check result: the full TTL, or an hour when a source that
 * moves the score failed or timed out, so a "clean" that only means VirusTotal
 * was down does not stand for a week.
 *
 * `rate_limited` keeps the full TTL on purpose. A spent daily quota or a
 * refused resolver answers the same an hour later, and re-running every lookup
 * that often would spend the other sources' quota to learn nothing.
 */
function resultTtl(result: AnyCheckResult): number {
  const partial = result.sources.some(
    (s) => s.source.weight > 0 && (s.status === "error" || s.status === "timeout"),
  );
  return partial ? Math.min(PARTIAL_TTL_SECONDS, ttlSeconds()) : ttlSeconds();
}

// `undefined` = not yet resolved, `null` = no credentials (cache disabled).
let client: Redis | null | undefined;

/**
 * Cut an Upstash config error at its "Received: <the url>" tail. That tail is
 * the part that must never reach the log, because a rediss:// string embeds the
 * password.
 *
 * Exported for its test. It replaces a regex that matched an optional leading
 * whitespace run before the literal, then everything after it. Scanned from
 * every offset, that leading run costs quadratic time on a long message with no
 * tail (typescript:S8786); indexOf does the same job in one pass.
 */
export function truncateAtReceived(message: string): string {
  const at = message.indexOf("Received:");
  return at === -1 ? message : message.slice(0, at).trimEnd();
}

/** First value that is set and non-blank; treats "" the same as unset. */
function firstNonEmpty(...values: (string | undefined)[]): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function getClient(): Redis | null {
  if (client !== undefined) return client;
  // Accept both the standard Upstash names and the KV_* names that Vercel's
  // Upstash Marketplace integration injects. Empty strings count as unset, so a
  // blank UPSTASH_* var doesn't shadow a populated KV_* one.
  const url = firstNonEmpty(
    process.env.UPSTASH_REDIS_REST_URL,
    process.env.KV_REST_API_URL,
  );
  const token = firstNonEmpty(
    process.env.UPSTASH_REDIS_REST_TOKEN,
    process.env.KV_REST_API_TOKEN,
  );
  if (!url || !token) {
    client = null;
    return client;
  }
  // The REST client needs the https:// endpoint, not the rediss:// connection
  // string (Vercel exposes that one as KV_URL / REDIS_URL). Reject a non-REST
  // URL up front with an actionable hint — and never log the value itself,
  // since a rediss:// string embeds the password.
  if (!/^https:\/\//i.test(url)) {
    console.error(
      "[ti] cache disabled: REST URL must start with https:// — got a " +
        "non-REST URL (likely a rediss:// connection string). Point " +
        "UPSTASH_REDIS_REST_URL / KV_REST_API_URL at the Upstash REST endpoint.",
    );
    client = null;
    return client;
  }
  // Any other malformed URL makes `new Redis` throw; degrade to "no cache"
  // rather than crashing the page. Log only the message head, never the URL.
  try {
    client = new Redis({ url, token });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      "[ti] cache disabled - invalid Redis config:",
      truncateAtReceived(message),
    );
    client = null;
  }
  return client;
}

export function cacheEnabled(): boolean {
  return getClient() !== null;
}

/** Shared Redis client (or null when no credentials), reused by history. */
export function getRedis(): Redis | null {
  return getClient();
}

/** Read a cached value by prefix+key, or null on miss / when caching is off. */
async function getCached<T>(prefix: string, key: string): Promise<T | null> {
  const redis = getClient();
  if (!redis) return null;
  try {
    return (await redis.get<T>(prefix + key)) ?? null;
  } catch (err) {
    console.error("[ti] cache read failed:", err);
    return null;
  }
}

/** Store a value under prefix+key with the given TTL (the default, unless
 *  overridden). Failures are swallowed. */
async function setCached<T>(
  prefix: string,
  key: string,
  value: T,
  ttl: number = ttlSeconds(),
): Promise<void> {
  const redis = getClient();
  if (!redis) return;
  try {
    await redis.set(prefix + key, value, { ex: ttl });
  } catch (err) {
    console.error("[ti] cache write failed:", err);
  }
}

/** Returns the cached result for an IP, or null on miss / when caching is off. */
export function getCachedResult(ip: string): Promise<CheckResult | null> {
  return getCached<CheckResult>(KEY_PREFIX, ip);
}

/** Stores a result under its IP (see resultTtl). Failures are swallowed. */
export function setCachedResult(ip: string, result: CheckResult): Promise<void> {
  return setCached(KEY_PREFIX, ip, result, resultTtl(result));
}

/** What GreyNoise answers "what is this address", independent of its score. */
export interface GreyNoiseIdentification {
  classification: string;
  noise?: boolean;
  riot?: boolean;
  actor?: string;
  link?: string;
  lastSeen?: string;
}

/** Returns the last identification GreyNoise gave for an IP, or null on miss /
 *  when caching is off. Kept far longer than a result, so a rate-limited day
 *  doesn't lose an identification a live check already established. */
export function getCachedGreyNoiseIdentification(
  ip: string,
): Promise<GreyNoiseIdentification | null> {
  return getCached<GreyNoiseIdentification>(GREYNOISE_ID_KEY_PREFIX, ip);
}

/** Stores a GreyNoise identification for 30 days. Failures are swallowed. */
export function setCachedGreyNoiseIdentification(
  ip: string,
  identification: GreyNoiseIdentification,
): Promise<void> {
  return setCached(
    GREYNOISE_ID_KEY_PREFIX,
    ip,
    identification,
    GREYNOISE_ID_TTL_SECONDS,
  );
}

/** Returns the cached result for a domain, or null on miss / when caching is off. */
export function getCachedDomainResult(
  domain: string,
): Promise<DomainCheckResult | null> {
  return getCached<DomainCheckResult>(DOMAIN_KEY_PREFIX, domain);
}

/** Stores a domain result (see resultTtl). Failures are swallowed. */
export function setCachedDomainResult(
  domain: string,
  result: DomainCheckResult,
): Promise<void> {
  return setCached(DOMAIN_KEY_PREFIX, domain, result, resultTtl(result));
}

/** Returns the stored active-scan batch for an indicator, or null on miss. */
export function getCachedScanBatch(
  indicator: string,
): Promise<ActiveScanBatch | null> {
  return getCached<ActiveScanBatch>(SCAN_KEY_PREFIX, indicator);
}

/** Stores an active-scan batch, so a reload resumes polling instead of
 *  submitting the same page again and spending the quota twice. */
export function setCachedScanBatch(
  indicator: string,
  batch: ActiveScanBatch,
): Promise<void> {
  return setCached(SCAN_KEY_PREFIX, indicator, batch);
}

/** Returns the cached result for a hash, or null on miss / when caching is off. */
export function getCachedHashResult(
  hash: string,
): Promise<HashCheckResult | null> {
  return getCached<HashCheckResult>(HASH_KEY_PREFIX, hash);
}

/** Stores a hash result (see resultTtl). Failures are swallowed. */
export function setCachedHashResult(
  hash: string,
  result: HashCheckResult,
): Promise<void> {
  return setCached(HASH_KEY_PREFIX, hash, result, resultTtl(result));
}

/**
 * The cached passive result for an indicator of any kind, keyed the way that
 * kind's route keys it.
 *
 * Two pages need this dispatch, `/check/[ioc]` for the permalink it renders and
 * `/scan/[indicator]` for its subject's identity record, and a private copy in
 * either is a copy that can be given a new kind without the other learning
 * about it.
 */
export function getCachedResultFor(
  kind: LookupType,
  indicator: string,
): Promise<AnyCheckResult | null> {
  if (kind === "domain") return getCachedDomainResult(indicator);
  if (kind === "hash") return getCachedHashResult(indicator);
  return getCachedResult(indicator);
}
