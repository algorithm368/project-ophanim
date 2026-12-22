import type { GeoContext, SourceFinding, TiSource } from "../types";
import { errorMessage, getJson, isTimeout } from "../http";

interface NetworkInfoResponse {
  data?: {
    /** The announced prefix the IP falls within, e.g. "27.254.104.0/23". */
    prefix?: string;
    /** ASNs announcing that prefix. */
    asns?: string[];
  };
}

interface RpkiResponse {
  data?: { status?: string };
}

/** RIPEstat's live rpki-validation endpoint (routinator) returns one of
 *  valid / invalid_asn / invalid_length / unknown — never the bare "invalid"
 *  this used to check for, which meant it silently never matched a real
 *  response. Either invalid_* is a soft route-hijack signal ("the wrong AS
 *  is announcing this prefix", or "with too specific a mask"); "valid" and
 *  "unknown" (no ROA at all, still most of the internet) add no tag. */
export function rpkiCategories(status: string | undefined): string[] {
  return status?.startsWith("invalid") ? ["rpki-invalid"] : [];
}

/**
 * RPKI origin validation for the announcing AS + prefix. Exported so the
 * domain-side RPKI source (which validates a resolved IP's route rather than
 * the indicator itself) can reuse the exact same call.
 *
 * `undefined` and `null` are not the same fact: `undefined` means RIPEstat
 * answered and published no status (the common "no ROA" case); `null` means
 * the request itself failed (a timeout, a non-2xx, a thrown error) and there
 * is no answer to read at all. Collapsing the two would let an outage read
 * as "no ROA published", a specific claim about routing state the failed
 * request never actually established. `ripeStatSource` below treats them
 * alike deliberately (RPKI is a best-effort +1 call there); the domain-side
 * `rpkiSource` does not, and needs the distinction to avoid asserting it.
 */
export async function fetchRpkiStatus(
  asn: string,
  prefix: string,
  signal: AbortSignal,
): Promise<string | null | undefined> {
  try {
    const { ok, data } = await getJson<RpkiResponse>(
      `https://stat.ripe.net/data/rpki-validation/data.json?resource=AS${asn}&prefix=${encodeURIComponent(prefix)}`,
      signal,
    );
    return ok ? data?.data?.status : null;
  } catch {
    return null;
  }
}

/** RIPEstat's network-info: the announced prefix + ASN(s) an IP falls under.
 *  Exported for the same reason as fetchRpkiStatus above. Throws when the lookup
 *  failed, so no caller can read an outage as "not announced in BGP". */
export async function fetchNetworkInfo(
  ip: string,
  signal: AbortSignal,
): Promise<NetworkInfoResponse["data"]> {
  const { ok, status, data } = await getJson<NetworkInfoResponse>(
    `https://stat.ripe.net/data/network-info/data.json?resource=${ip}`,
    signal,
  );
  if (!ok || !data) throw new Error(`RIPEstat HTTP ${status}`);
  return data.data;
}

/** Map RIPEstat network-info into a context finding (announced prefix + ASN). */
export function ripestatFinding(data: NetworkInfoResponse["data"]): SourceFinding {
  const prefix = data?.prefix;
  const asns = (data?.asns ?? []).filter(Boolean);

  if (!prefix && asns.length === 0) {
    return { status: "ok", summary: "Not announced in BGP" };
  }

  const asnLabel = asns.map((a) => `AS${a}`).join(", ");
  const geo: GeoContext | undefined = asns[0]
    ? { asn: `AS${asns[0]}` }
    : undefined;

  return {
    status: "ok",
    summary: [prefix && `Announced as ${prefix}`, asnLabel && `by ${asnLabel}`]
      .filter(Boolean)
      .join(" "),
    geo,
    details: { prefix, asns },
  };
}

/** RIPEstat (RIPE NCC): BGP routing context — announced prefix + ASN (no key). */
export const ripeStatSource: TiSource = {
  meta: {
    id: "ripestat",
    name: "RIPEstat",
    url: "https://stat.ripe.net",
    category: "context",
    requiresKey: false,
    weight: 0,
    families: [4, 6],
    // stat.ripe.net can be slow under load; give it more headroom than the
    // 8s default so this enrichment isn't lost to a timeout.
    timeoutMs: 12000,
  },
  isEnabled: () => true,
  async check(ip, signal): Promise<SourceFinding> {
    try {
      const { ok, status, data } = await getJson<NetworkInfoResponse>(
        `https://stat.ripe.net/data/network-info/data.json?resource=${ip}`,
        signal,
      );
      if (!ok || !data) return { status: "error", error: `HTTP ${status}` };

      const finding = ripestatFinding(data.data);
      // +1 best-effort call: validate the prefix's RPKI origin for the AS.
      const asn = (data.data?.asns ?? []).find(Boolean);
      const prefix = data.data?.prefix;
      // A failed RPKI probe is a lost bonus, not a finding of its own — this
      // whole check() has already succeeded on the network-info half, so
      // null (request failed) is folded into undefined (no signal) rather
      // than propagated as this source's own error.
      const rpkiStatus =
        asn && prefix ? (await fetchRpkiStatus(asn, prefix, signal)) ?? undefined : undefined;

      return {
        ...finding,
        categories: rpkiCategories(rpkiStatus),
        details: { ...finding.details, rpkiStatus },
        raw: data,
      };
    } catch (err) {
      return {
        status: isTimeout(err) ? "timeout" : "error",
        error: errorMessage(err),
      };
    }
  },
};
