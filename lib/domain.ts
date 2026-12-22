export interface ParsedDomain {
  /** Normalized hostname: lowercased, scheme/path/port stripped. */
  domain: string;
  /** Best-effort registrable domain (eTLD+1), used for WHOIS/RDAP lookups. */
  registrable: string;
  labels: string[];
  /** True for special-use names that can't be meaningfully checked against TI. */
  isReserved: boolean;
  /** Why a reserved name can't be checked. */
  scopeNote?: string;
}

// RFC 2606 / RFC 6761 special-use TLDs that never point at real infrastructure.
const RESERVED_TLDS: Record<string, string> = {
  test: "Reserved for testing (RFC 2606)",
  example: "Reserved for documentation (RFC 2606)",
  invalid: "Reserved as invalid (RFC 2606)",
  localhost: "Loopback name (RFC 6761)",
  local: "mDNS local name (RFC 6762)",
  onion: "Tor hidden service (RFC 7686)",
  internal: "Reserved for private use",
};

// RFC 2606 documentation second-level domains.
const RESERVED_DOMAINS: Record<string, string> = {
  "example.com": "Reserved for documentation (RFC 2606)",
  "example.net": "Reserved for documentation (RFC 2606)",
  "example.org": "Reserved for documentation (RFC 2606)",
};

function reservedNote(labels: string[], registrable: string): string | undefined {
  const tld = labels.at(-1)!;
  return RESERVED_TLDS[tld] ?? RESERVED_DOMAINS[registrable];
}

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
// Label: 1-63 chars, alphanumeric + hyphen, no leading/trailing hyphen.
const LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

// Second-level labels that country registries sell names under, as in com.ar or
// co.il. ponytail: a rule and a short list, not the full Public Suffix List. If
// more countries turn up wrong, move to a package that ships that list.
const GENERIC_SLDS = new Set(["com", "co", "net", "org", "gov", "edu", "ac", "mil", "gob"]);

// Country suffixes whose second label is not one of the generic ones above.
const MULTI_TLDS = new Set([
  "me.uk", "ltd.uk", "plc.uk", "sch.uk", "nhs.uk", "police.uk",
  "in.th", "go.th", "or.th", "mi.th",
  "ne.jp", "or.jp", "go.jp", "ad.jp",
  "or.kr", "go.kr", "ne.kr", "re.kr",
  "web.id", "or.id", "go.id", "sch.id", "my.id", "biz.id",
  "or.ke", "go.ke", "or.tz", "go.tz", "or.ug", "go.ug",
  "or.at", "gv.at", "id.au", "asn.au", "web.za", "nic.in", "firm.in",
]);

/** Whether the last two labels are a suffix names are sold under, not a name. */
function isCountrySuffix(sld: string, tld: string): boolean {
  return (tld.length === 2 && GENERIC_SLDS.has(sld)) || MULTI_TLDS.has(`${sld}.${tld}`);
}

/**
 * Parse and validate a domain name. Accepts bare hostnames or pasted URLs
 * (scheme/path/port are stripped). Returns null for IPs or anything that
 * isn't a syntactically valid registrable hostname.
 */
export function parseDomain(input: string): ParsedDomain | null {
  let value = input.trim().toLowerCase();
  if (!value) return null;

  // Pull the hostname out of anything URL-shaped. A name in its own script goes
  // the same way, because the URL parser is what turns it into punycode.
  if (/[/@]|\P{ASCII}/u.test(value)) {
    try {
      const withScheme = value.includes("://") ? value : `http://${value}`;
      value = new URL(withScheme).hostname;
    } catch {
      value = value.split("/")[0];
    }
  }

  // Strip a trailing root dot and any :port.
  value = value.replace(/\.$/, "").split(":")[0];
  if (!value) return null;

  // Reject IP literals - those belong in the IP checker.
  if (IPV4_RE.test(value) || value.includes(":")) return null;

  const labels = value.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((l) => LABEL_RE.test(l))) return null;

  // split() never returns an empty list, so there is always a last label.
  const tld = labels.at(-1)!;
  if (!/^[a-z]{2,}$/.test(tld) && !tld.startsWith("xn--")) return null;

  const lastTwo = labels.slice(-2).join(".");
  const registrable =
    labels.length >= 3 && isCountrySuffix(labels.at(-2)!, tld)
      ? labels.slice(-3).join(".")
      : lastTwo;

  const scopeNote = reservedNote(labels, registrable);

  return {
    domain: value,
    registrable,
    labels,
    isReserved: Boolean(scopeNote),
    scopeNote,
  };
}
