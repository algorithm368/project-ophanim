import { ipv4Range, ipv4ToLong } from "./cidr";
import { getJson, getText } from "./http";
import { sharedLoader } from "./shared-feed";

/** A provider's published prefix, with whatever detail they publish alongside. */
export interface CloudPrefix {
  cidr: string;
  provider: string;
  region?: string;
  service?: string;
}

interface AwsRanges {
  prefixes?: { ip_prefix?: string; region?: string; service?: string }[];
}

interface GcpRanges {
  prefixes?: { ipv4Prefix?: string; service?: string; scope?: string }[];
}

interface AzureRanges {
  values?: {
    properties?: { region?: string; systemService?: string; addressPrefixes?: string[] };
  }[];
}

const AWS_URL = "https://ip-ranges.amazonaws.com/ip-ranges.json";
const GCP_URL = "https://www.gstatic.com/ipranges/cloud.json";
const CLOUDFLARE_URL = "https://www.cloudflare.com/ips-v4";
// Microsoft publishes no stable URL for the ranges file itself: this page
// serves a new ServiceTags_Public_<date>.json link every week, so fetching
// Azure is two hops - read the page, then follow the link it names today.
const AZURE_INDEX_URL =
  "https://www.microsoft.com/en-us/download/confirmation.aspx?id=56519";

// Providers publish these on a schedule measured in hours, and the cost of a
// stale entry is a slightly wrong label, so the refresh is lazy and generous.
const TTL_MS = 12 * 60 * 60 * 1000;
/** A list with a provider missing is kept only this long, so one failed download
 *  does not hide that provider for half a day. */
const PARTIAL_TTL_MS = 5 * 60 * 1000;

/** A published block with its bounds already worked out. */
export type CloudRange = CloudPrefix & { start: number; size: number };

/** Parse each block once. The lists hold about 85,000 blocks, and reading them
 *  as text again for every address blocked the server for some 90 ms a time. */
export function indexPrefixes(prefixes: CloudPrefix[]): CloudRange[] {
  return prefixes.flatMap((prefix) => {
    const range = ipv4Range(prefix.cidr);
    return range ? [{ ...prefix, ...range }] : [];
  });
}

/** The narrowest block containing the address. AWS publishes a broad AMAZON
 *  prefix and per-service ones over the same space, and the narrow one is the
 *  informative answer. */
export function matchPrefix(ip: string, ranges: CloudRange[]): CloudPrefix | undefined {
  const long = ipv4ToLong(ip);
  if (long === null) return undefined;
  let best: CloudRange | undefined;
  for (const range of ranges) {
    if (long < range.start || long >= range.start + range.size) continue;
    if (!best || range.size < best.size) best = range;
  }
  return best;
}

export function parseAws(data: AwsRanges): CloudPrefix[] {
  return (data.prefixes ?? [])
    .filter((p) => p.ip_prefix)
    .map((p) => ({
      cidr: p.ip_prefix as string,
      provider: "Amazon Web Services",
      region: p.region && p.region !== "GLOBAL" ? p.region : undefined,
      // "AMAZON" is the catch-all that covers every other service, so it says
      // nothing that the provider name has not already said.
      service: p.service && p.service !== "AMAZON" ? p.service : undefined,
    }));
}

export function parseGcp(data: GcpRanges): CloudPrefix[] {
  return (data.prefixes ?? [])
    .filter((p) => p.ipv4Prefix)
    .map((p) => ({
      cidr: p.ipv4Prefix as string,
      provider: "Google Cloud",
      region: p.scope && p.scope !== "global" ? p.scope : undefined,
      service: p.service,
    }));
}

export function parseCloudflare(text: string): CloudPrefix[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes("/"))
    .map((cidr) => ({ cidr, provider: "Cloudflare" }));
}

/**
 * Service tags cover both address families; only IPv4 is in scope here, the
 * same restriction `ipv4Range` carries. A region-only breakdown
 * of the umbrella tag ("AzureCloud.eastus") has no `systemService` of its own,
 * so it passes through with `service` undefined exactly like AWS's broad
 * "AMAZON" catch-all - `matchPrefix` still prefers it over the umbrella tag
 * when it is the narrower block, so the region survives even without a name.
 */
export function parseAzure(data: AzureRanges): CloudPrefix[] {
  const prefixes: CloudPrefix[] = [];
  for (const v of data.values ?? []) {
    const region = v.properties?.region || undefined;
    const service = v.properties?.systemService || undefined;
    for (const cidr of v.properties?.addressPrefixes ?? []) {
      if (cidr.includes(":")) continue;
      prefixes.push({ cidr, provider: "Microsoft Azure", region, service });
    }
  }
  return prefixes;
}

/** The page embeds today's dated JSON link in more than one place (a script
 *  blob and the download button's href); the first match is enough. */
export function extractAzureJsonUrl(html: string): string | undefined {
  return /https:\/\/download\.microsoft\.com\/download\/[^"'\s]+\.json/i.exec(html)?.[0];
}

/** Two sequential hops because the JSON has no stable URL; a failure at either
 *  one drops only Azure, same as every other provider below. */
async function fetchAzurePrefixes(signal: AbortSignal): Promise<CloudPrefix[]> {
  const index = await getText(AZURE_INDEX_URL, signal);
  const jsonUrl = index.ok ? extractAzureJsonUrl(index.text) : undefined;
  if (!jsonUrl) return [];
  const data = await getJson<AzureRanges>(jsonUrl, signal);
  return data.ok && data.data ? parseAzure(data.data) : [];
}

/** `complete` is false when a provider's list could not be fetched. A hit still
 *  stands then, but a miss proves nothing. */
export interface CloudRanges {
  ranges: CloudRange[];
  complete: boolean;
}

let cache: (CloudRanges & { expiresAt: number }) | null = null;

/**
 * Each provider is fetched independently and a failure drops only that
 * provider: a partial answer is a correct answer about the providers that did
 * respond, and the ASN table in `cloud.ts` still covers the rest.
 */
const download = sharedLoader(async (signal): Promise<CloudRanges> => {
  const [aws, gcp, cloudflare, azure] = await Promise.allSettled([
    getJson<AwsRanges>(AWS_URL, signal),
    getJson<GcpRanges>(GCP_URL, signal),
    getText(CLOUDFLARE_URL, signal),
    fetchAzurePrefixes(signal),
  ]);

  const lists = [
    aws.status === "fulfilled" && aws.value.ok && aws.value.data ? parseAws(aws.value.data) : [],
    gcp.status === "fulfilled" && gcp.value.ok && gcp.value.data ? parseGcp(gcp.value.data) : [],
    cloudflare.status === "fulfilled" && cloudflare.value.ok
      ? parseCloudflare(cloudflare.value.text)
      : [],
    azure.status === "fulfilled" ? azure.value : [],
  ].map(indexPrefixes);
  const ranges = lists.flat();
  const complete = lists.every((list) => list.length > 0);

  // Only cache a useful answer, so a total outage retries on the next lookup
  // instead of pinning an empty set.
  if (ranges.length > 0) {
    cache = { ranges, complete, expiresAt: Date.now() + (complete ? TTL_MS : PARTIAL_TTL_MS) };
  }
  return { ranges, complete };
});

/** The published prefix set, refreshed twice a day once every list is in. */
export async function cloudPrefixes(signal: AbortSignal): Promise<CloudRanges> {
  if (cache && Date.now() < cache.expiresAt) return cache;
  return download(signal);
}

/** Reset the module cache. Tests only. */
export function resetCloudPrefixCache(): void {
  cache = null;
  download.reset();
}
