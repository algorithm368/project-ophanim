import { describe, expect, it } from "vitest";
import { domainFacts, hashFacts, ipFacts, roughAge } from "@/lib/ti/facts";
import type {
  CheckResult,
  DomainCheckResult,
  HashCheckResult,
  SourceResult,
} from "@/lib/ti/types";

function src(
  id: string,
  finding: Partial<SourceResult> = {},
  name = id,
): SourceResult {
  return {
    source: {
      id,
      name,
      url: "",
      category: "reputation",
      requiresKey: false,
    } as SourceResult["source"],
    enabled: true,
    durationMs: 1,
    status: "ok",
    ...finding,
  } as SourceResult;
}

const base = {
  checkedAt: "2026-12-22T00:00:00Z",
  riskScore: 0,
  verdict: "clean" as const,
  stats: {
    total: 0,
    queried: 0,
    flagged: 0,
    skipped: 0,
    errored: 0,
    rateLimited: 0,
  },
};

const field = <T>(value: T) => ({
  value,
  confidence: "high" as const,
  score: 1,
  agreement: 1,
  sources: [],
});

describe("ipFacts", () => {
  it("says where it is, what kind of host, what it was reported for and what it exposes", () => {
    const result: CheckResult = {
      ...base,
      ip: "185.220.101.1",
      geoResolution: {
        country: field("Germany"),
        asn: field("AS60729"),
        asnOrg: field("Zwiebelfreunde e.V."),
        flags: {
          isHosting: true,
          isProxy: false,
          isMobile: false,
          sources: {},
        },
        providerCount: 3,
      },
      sources: [
        src("tor-project", { categories: ["tor", "tor-exit"] }),
        src("abuseipdb", {
          malicious: true,
          lastSeen: "2026-12-20T10:00:00Z",
          categories: ["tor", "ssh", "brute-force"],
          details: {
            reportCategories: [
              { name: "SSH", count: 9 },
              { name: "Brute-Force", count: 7 },
            ],
          },
        }),
        src("threatfox", {
          malicious: true,
          categories: ["botnet_cc", "malicious"],
        }),
        src("dnsbl", { malicious: true, categories: ["Spamhaus ZEN"] }),
        src("shodan-internetdb", {
          details: { ports: [22, 443], vulns: ["CVE-2024-1"] },
        }),
      ],
    };
    expect(ipFacts(result)).toEqual([
      "Located in Germany, on AS60729 Zwiebelfreunde e.V.",
      "A Tor exit node",
      "A hosting or data center address",
      "Reported for SSH, Brute-Force, botnet cc, last on 2026-12-20",
      "Open ports 22, 443",
      "Known vulnerabilities CVE-2024-1",
    ]);
  });

  it("names the cloud and the research scanner", () => {
    const facts = ipFacts({
      ...base,
      ip: "1.2.3.4",
      sources: [
        src("scanner-id", { details: { operator: "Censys" } }),
        src("cloud-range", { details: { provider: "AWS", service: "EC2" } }),
      ],
    });
    expect(facts).toEqual([
      "An internet research scanner run by Censys",
      "Hosted on AWS (EC2)",
    ]);
  });

  it("never names a source or feed, even when a category does", () => {
    const facts = ipFacts({
      ...base,
      ip: "1.2.3.4",
      sources: [
        src("et-open", {
          malicious: true,
          categories: ["compromised", "et-open"],
        }),
        src("spamhaus-drop", {
          malicious: true,
          categories: ["spamhaus-drop", "criminal-netblock"],
        }),
        src(
          "greynoise",
          { malicious: true, categories: ["GreyNoise malicious"] },
          "GreyNoise",
        ),
      ],
    });
    expect(facts).toEqual(["Reported for compromised, criminal-netblock"]);
  });

  it("says nothing it does not know", () => {
    expect(ipFacts({ ...base, ip: "1.2.3.4", sources: [] })).toEqual([]);
  });
});

describe("domainFacts", () => {
  it("says what the site is, how old, and where it is hosted", () => {
    const result: DomainCheckResult = {
      ...base,
      domain: "pornhub.com",
      context: {
        categories: ["Adult Themes", "adult themes", "Pornography"],
        ageDays: 9900,
        registrar: "MarkMonitor Inc.",
      },
      geoResolution: {
        country: field("United States"),
        asnOrg: field("Reflected Networks"),
        flags: {
          isHosting: false,
          isProxy: false,
          isMobile: false,
          sources: {},
        },
        providerCount: 1,
      },
      sources: [],
    };
    expect(domainFacts(result)).toEqual([
      "Categorized as Adult Themes, Pornography",
      "Registered 27 years ago through MarkMonitor Inc.",
      "Hosted in United States, on Reflected Networks",
    ]);
  });

  it("says a dead name does not exist, and what it was listed for", () => {
    const facts = domainFacts({
      ...base,
      domain: "x.top",
      context: { nxdomain: true, ageDays: 3 },
      sources: [
        src("openphish", { malicious: true, categories: ["phishing"] }),
      ],
    });
    expect(facts).toEqual([
      "Does not resolve: the name does not exist in DNS",
      "Registered 3 days ago",
      "Listed for phishing",
    ]);
  });
});

describe("hashFacts", () => {
  it("gives the family, names, type and when it was seen", () => {
    const result: HashCheckResult = {
      ...base,
      hash: "a".repeat(64),
      algorithm: "sha256",
      context: {
        malwareFamily: "Emotet",
        threatLabel: "trojan.emotet/heur",
        fileName: "invoice.exe",
        fileNames: ["invoice.exe", "doc.exe"],
        fileType: "Win32 EXE",
        fileSize: 1024,
        firstSeen: "2026-01-02T00:00:00Z",
        lastSeen: "2026-03-04T00:00:00Z",
      },
      sources: [
        src("malwarebazaar", {
          malicious: true,
          categories: ["Emotet", "exe", "heodo"],
        }),
        src("hashlookup", {
          malicious: true,
          categories: ["malshare"],
          details: {},
        }),
      ],
    };
    expect(hashFacts(result)).toEqual([
      "Identified as Emotet, trojan.emotet/heur",
      "Known as invoice.exe, doc.exe",
      "File type Win32 EXE, 1024 bytes",
      "First seen 2026-01-02, last seen 2026-03-04",
      "Tagged exe, heodo",
    ]);
  });

  it("says a known legitimate file is one, and a miss says nothing", () => {
    const hit = hashFacts({
      ...base,
      hash: "b".repeat(40),
      algorithm: "sha1",
      sources: [src("hashlookup", { details: { fileName: "kernel32.dll" } })],
    });
    expect(hit).toEqual([
      "A known legitimate file, listed in a database of known software",
    ]);
    const miss = hashFacts({
      ...base,
      hash: "b".repeat(40),
      algorithm: "sha1",
      sources: [
        src("hashlookup", { summary: "Not in the known-files database" }),
      ],
    });
    expect(miss).toEqual([]);
  });
});

describe("roughAge", () => {
  it("says days, then months, then years", () => {
    expect(roughAge(1)).toBe("1 day");
    expect(roughAge(45)).toBe("45 days");
    expect(roughAge(90)).toBe("3 months");
    expect(roughAge(9900)).toBe("27 years");
  });
});
