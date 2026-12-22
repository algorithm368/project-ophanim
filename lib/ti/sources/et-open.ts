import type { SourceFinding, TiSource } from "../types";
import { errorMessage, getText, isTimeout } from "../http";
import { sharedLoader } from "../shared-feed";
import { parseIPv4 } from "@/lib/ip";

const FEED_URL =
  "https://rules.emergingthreats.net/blockrules/compromised-ips.txt";
const TTL_MS = 60 * 60 * 1000; // 1 hour

interface Cache {
  ips: Set<string>;
  fetchedAt: number;
}

let cache: Cache | null = null;

/** Parse the ET Open compromised-IPs feed into a Set. Only lines that are an
 *  address count, so an HTML error page parses to nothing. */
export function parseCompromisedFeed(text: string): Set<string> {
  const ips = new Set<string>();
  for (const line of text.split("\n")) {
    const v = line.trim();
    if (parseIPv4(v)) ips.add(v);
  }
  return ips;
}

const download = sharedLoader(async (signal): Promise<Cache> => {
  const { ok, status, text } = await getText(FEED_URL, signal);
  if (!ok) throw new Error(`feed unavailable (HTTP ${status})`);
  const ips = parseCompromisedFeed(text);
  // Caching an empty list would answer "not listed" for every IP for an hour.
  if (ips.size === 0) throw new Error("feed had no entries");
  cache = { ips, fetchedAt: Date.now() };
  return cache;
});

async function loadFeed(signal: AbortSignal): Promise<Cache> {
  if (cache && Date.now() - cache.fetchedAt < TTL_MS) return cache;
  return download(signal);
}

/** Emerging Threats Open: known compromised hosts blocklist (no key). */
export const etOpenSource: TiSource = {
  meta: {
    id: "et-open",
    name: "ET Open",
    url: "https://rules.emergingthreats.net",
    category: "blocklist",
    requiresKey: false,
    weight: 0.9,
  },
  isEnabled: () => true,
  async check(ip, signal): Promise<SourceFinding> {
    try {
      const { ips } = await loadFeed(signal);
      if (!ips.has(ip)) {
        return {
          status: "ok",
          score: 0,
          summary: "Not on the ET Open compromised-hosts list",
        };
      }
      return {
        status: "ok",
        malicious: true,
        score: 85,
        categories: ["compromised", "et-open"],
        summary: "Listed as a known compromised host (ET Open)",
        details: { list: "compromised-ips", listSize: ips.size },
      };
    } catch (err) {
      return {
        status: isTimeout(err) ? "timeout" : "error",
        error: errorMessage(err),
      };
    }
  },
};
