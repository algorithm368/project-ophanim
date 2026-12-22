import { describe, expect, it } from "vitest";
import {
  asnLine,
  assignment,
  buildIdentity,
  caaIssuers,
  cleanAppName,
  countryName,
  dmarcReading,
  listedAs,
  longestRun,
  mailProvider,
  markParts,
  portList,
  signatureVital,
  splitAsn,
  typeWord,
  spfReading,
  standing,
  type IdentityRecord,
} from "@/lib/ti/identity";
import type {
  CheckResult,
  DomainCheckResult,
  DomainContext,
  HashCheckResult,
  HashContext,
  SourceResult,
} from "@/lib/ti/types";
import { MAX_CERTS } from "@/lib/ti/deep";
import { src, stats } from "@/lib/ti/subject-record.test";

const NOW = Date.UTC(2026, 8, 13, 12, 0, 0);

function ip(opts: Partial<CheckResult> & { sources?: SourceResult[] } = {}): CheckResult {
  return {
    ip: "185.220.101.47",
    scope: "public",
    verdict: "malicious",
    riskScore: 75,
    checkedAt: new Date(NOW).toISOString(),
    sources: [],
    stats: stats(0),
    ...opts,
  } as CheckResult;
}

function domain(ctx?: DomainContext, opts: Partial<DomainCheckResult> = {}): DomainCheckResult {
  return {
    domain: "example.test",
    verdict: "clean",
    riskScore: 0,
    checkedAt: new Date(NOW).toISOString(),
    sources: [],
    stats: stats(0),
    context: ctx,
    ...opts,
  } as DomainCheckResult;
}

function hash(ctx?: HashContext, sources: SourceResult[] = []): HashCheckResult {
  return {
    hash: "f5715822a11648fad7519ace3e9a1d0c",
    algorithm: "md5",
    verdict: "malicious",
    riskScore: 80,
    checkedAt: new Date(NOW).toISOString(),
    sources,
    stats: stats(0),
    context: ctx,
  } as HashCheckResult;
}

const find = (rec: IdentityRecord, key: string) => rec.fields.find((c) => c.key === key);
const keys = (rec: IdentityRecord) => rec.fields.map((c) => c.key);

/** A resolved geo field, shaped like `ResolvedField<string>`. */
function resolved(value: string, sources: string[]) {
  return { value, confidence: "high" as const, score: 1, agreement: 1, sources };
}

function geoRes(country: string, code: string, city?: string) {
  return {
    country: resolved(country, ["a"]),
    city: city ? resolved(city, ["a"]) : undefined,
    countryCode: code,
    providerCount: 9,
    flags: { isHosting: false, isProxy: false, isMobile: false, sources: {} },
  };
}

describe("the fixed list", () => {
  it("renders every field in the same order whether or not there is data", () => {
    // The order is the contract: the eye learns where a fact lives and stops
    // reading labels, which only holds if nothing ever moves or disappears.
    const empty = buildIdentity(ip());
    const full = buildIdentity(
      ip({
        geo: { reverse: "tor-exit-47.for-privacy.net", asn: "AS60729" },
        geoResolution: geoRes("Germany", "DE", "Berlin"),
        sources: [src({ id: "rdap-ip", details: { networkName: "TOR-EXIT" } })],
      }),
    );
    expect(keys(empty)).toEqual(keys(full));
    expect(empty.fields.length).toBeGreaterThan(15);
  });

  it("prints an absence rather than dropping the row", () => {
    // `assignment` is the one field that always answers: with nothing to read
    // it says "unclassified", which is a stated absence rather than a gap.
    const rec = buildIdentity(ip());
    const gaps = rec.fields.filter((c) => c.key !== "assignment");
    expect(gaps.every((c) => c.value === "none published")).toBe(true);
    expect(gaps.every((c) => c.absent)).toBe(true);
  });

  it("marks a present field as present", () => {
    const rec = buildIdentity(ip({ geo: { reverse: "dns.google" } }));
    expect(find(rec, "name")?.value).toBe("dns.google");
    expect(find(rec, "name")?.absent).toBeUndefined();
  });

  it("leads with what the thing is", () => {
    const rec = buildIdentity(
      ip({ sources: [src({ id: "tor-project", categories: ["tor-exit"], details: { role: "exit" } })] }),
    );
    expect(rec.kind).toBe("Tor exit node");
  });

  it("keeps behaviour out entirely", () => {
    // Listings, reports and feed history are the panel's, and have their own
    // section below this card.
    const rec = buildIdentity(
      ip({ sources: [src({ id: "abuseipdb", details: { totalReports: 159 } })] }),
    );
    expect(keys(rec)).not.toContain("reports");
    expect(keys(rec)).not.toContain("blocklists");
  });
});

describe("values are fragments", () => {
  it("never repeats the label back inside the value", () => {
    const rec = buildIdentity(
      ip({
        sources: [
          src({
            id: "rdap-ip",
            details: {
              networkName: "TOR-EXIT",
              range: ".32 to .63",
              registeredAt: "2011-06-02T00:00:00Z",
            },
          }),
        ],
      }),
    );
    expect(find(rec, "block")?.value).toBe("TOR-EXIT, .32 to .63");
    expect(find(rec, "allocated")?.value).toBe("2011-06-02");
  });

  it("shortens a value when a part is missing, leaving no dangling comma", () => {
    const rec = buildIdentity(ip({ sources: [src({ id: "rdap-ip", details: { networkName: "GOGL" } })] }));
    expect(find(rec, "block")?.value).toBe("GOGL");
  });
});

describe("the name check", () => {
  it("says plainly which way it went", () => {
    const good = buildIdentity(
      ip({ geo: { reverse: "dns.google", fcrdns: { hostname: "dns.google", verified: true } } }),
    );
    expect(find(good, "fcrdns")?.value).toBe("yes, points back");
    expect(find(good, "fcrdns")?.notable).toBeUndefined();
  });

  it("marks an unconfirmed name notable, which is the forged-PTR signal", () => {
    const bad = buildIdentity(
      ip({ geo: { reverse: "totally.legit", fcrdns: { hostname: "totally.legit", verified: false } } }),
    );
    expect(find(bad, "fcrdns")?.notable).toBe(true);
  });

  it("reads as absent when the check never ran", () => {
    expect(find(buildIdentity(ip({ geo: { reverse: "x.test" } })), "fcrdns")?.absent).toBe(true);
  });
});

describe("listedAs", () => {
  it("ranks a disowned netblock above everything else", () => {
    // DROP is the one nobody should miss, so it wins even when the address is
    // also a Tor exit.
    const value = listedAs(
      ip({
        sources: [
          src({ id: "tor-project", categories: ["tor-exit"] }),
          src({
            id: "spamhaus-drop",
            categories: ["spamhaus-drop", "criminal-netblock"],
            details: { cidr: "45.148.10.0/24" },
          }),
        ],
      }),
    );
    expect(value).toBe("disowned block, 45.148.10.0/24");
  });

  it("distinguishes an exit from a relay", () => {
    expect(listedAs(ip({ sources: [src({ id: "tor-project", categories: ["tor-exit"] })] }))).toBe(
      "Tor exit, by the Tor project",
    );
    expect(listedAs(ip({ sources: [src({ id: "tor-project", categories: ["tor-relay"] })] }))).toBe(
      "Tor relay, by the Tor project",
    );
  });

  it("falls through to RIOT, then to a research scanner", () => {
    expect(listedAs(ip({ sources: [src({ id: "greynoise", details: { riot: true, actor: "Google" } })] }))).toBe(
      "Google, common service infrastructure",
    );
    expect(listedAs(ip({ sources: [src({ id: "scanner-id", details: { operator: "Censys" } })] }))).toBe(
      "research scanner, Censys",
    );
  });

  it("answers nothing when no list names it", () => {
    expect(listedAs(ip({ sources: [src({ id: "greynoise", details: { riot: false } })] }))).toBeUndefined();
  });
});

describe("asnLine", () => {
  it("does not print the holder twice when the ASN already names it", () => {
    // ip-api returns asn as "AS60729 Stiftung Erneuerbare Freiheit" and asnOrg
    // as the same holder.
    expect(asnLine("AS60729 Stiftung Erneuerbare Freiheit", "Stiftung Erneuerbare Freiheit")).toBe(
      "AS60729 Stiftung Erneuerbare Freiheit",
    );
  });

  it("appends a holder the number does not already carry", () => {
    expect(asnLine("AS15169", "Google LLC")).toBe("AS15169 Google LLC");
    expect(asnLine("AS15169", undefined)).toBe("AS15169");
    expect(asnLine(undefined, "Google LLC")).toBeUndefined();
  });
});

describe("assignment", () => {
  it("prefers the most specific flag, and always answers", () => {
    expect(assignment(ip({ geo: { isProxy: true, isHosting: true } }))).toBe("anonymizing proxy or VPN");
    expect(assignment(ip({ geo: { isMobile: true, isHosting: true } }))).toBe("cellular carrier");
    expect(assignment(ip({ geo: { isHosting: true } }))).toBe("hosting or datacentre");
  });

  it("hedges rather than guessing when nothing classified the address", () => {
    // It used to answer "residential or business" here, which is a guess with
    // no provider behind it. Issue #10 made the narrative hedge on exactly this
    // input; the caption under the Type cell was still asserting.
    expect(assignment(ip())).toBe("unclassified");
  });

  it("says what the cell above it says, rather than re-deciding", () => {
    // The two used to read the geo flags separately, so a front door printed
    // "FRONT DOOR" with "hosting or datacentre" directly underneath.
    const front = ip({
      geo: { isHosting: true },
      sources: [
        src({ id: "reverse-ip", details: { domainCount: 500, atCeiling: true } }),
        src({ id: "cloud-range", details: { provider: "Cloudflare" } }),
      ],
    });
    expect(typeWord(front)).toBe("Front door");
    expect(assignment(front)).toBe("reverse proxy, more than 500 names");
  });
});

describe("country", () => {
  it("names the place and carries the flag", () => {
    const claim = find(buildIdentity(ip({ geoResolution: geoRes("Germany", "DE", "Berlin") })), "country");
    expect(claim?.value).toBe("Germany, Berlin");
    expect(claim?.countryCode).toBe("DE");
  });

  it("marks the registry country when it does not match the measured one", () => {
    const rec = buildIdentity(
      ip({
        geoResolution: geoRes("The Netherlands", "NL"),
        sources: [src({ id: "rdap-ip", details: { allocationCountry: "AD" } })],
      }),
    );
    // A reader should not have to know that AD is Andorra.
    expect(find(rec, "filed")?.value).toBe("Andorra");
    expect(find(rec, "filed")?.notable).toBe(true);
  });

  it("does not call a matching registry country a conflict", () => {
    const rec = buildIdentity(
      ip({
        geoResolution: geoRes("Germany", "de"),
        sources: [src({ id: "rdap-ip", details: { allocationCountry: "DE" } })],
      }),
    );
    expect(find(rec, "filed")?.notable).toBeUndefined();
  });
});

describe("countryName", () => {
  it("expands a code and passes a missing one through", () => {
    expect(countryName("de")).toBe("Germany");
    expect(countryName(undefined)).toBeUndefined();
  });
});

describe("portList", () => {
  it("sorts numerically and names the well-known services", () => {
    expect(portList([443, 22, 80])).toBe("22 SSH, 80 HTTP, 443 HTTPS");
  });

  it("prints an unknown port as its number", () => {
    expect(portList([64738])).toBe("64738");
  });
});

describe("the address list", () => {
  it("separates a scanned host with no open ports from one nobody scanned", () => {
    const scanned = buildIdentity(ip({ sources: [src({ id: "shodan-internetdb", details: { ports: [] } })] }));
    expect(find(scanned, "ports")?.value).toBe("none found");
    expect(find(buildIdentity(ip()), "ports")?.absent).toBe(true);
  });

  it("prints every port, since there is no fold to hide the tail in", () => {
    const rec = buildIdentity(
      ip({ sources: [src({ id: "shodan-internetdb", details: { ports: [80, 443, 8080, 8443, 2052] } })] }),
    );
    expect(find(rec, "ports")?.value).toBe("80 HTTP, 443 HTTPS, 2052, 8080 HTTP-alt, 8443 HTTPS-alt");
  });

  it("drops a provider row that only repeats the AS holder", () => {
    expect(find(buildIdentity(ip({ geo: { isp: "Google LLC", asnOrg: "google llc" } })), "isp")?.absent).toBe(
      true,
    );
    expect(find(buildIdentity(ip({ geo: { isp: "Reseller BV", asnOrg: "Upstream SA" } })), "isp")?.value).toBe(
      "Reseller BV",
    );
  });

  it("counts the neighbours", () => {
    const busy = buildIdentity(ip({ sources: [src({ id: "reverse-ip", details: { domainCount: 15 } })] }));
    expect(find(busy, "sharing")?.value).toBe("15 other names");
    const lone = buildIdentity(ip({ sources: [src({ id: "reverse-ip", details: { domainCount: 1 } })] }));
    expect(find(lone, "sharing")?.value).toBe("1 other name");
    expect(
      find(buildIdentity(ip({ sources: [src({ id: "reverse-ip", details: { domainCount: 0 } })] })), "sharing")
        ?.absent,
    ).toBe(true);
  });

  it("states the RPKI outcome rather than only the good one", () => {
    const valid = buildIdentity(
      ip({ sources: [src({ id: "ripestat", details: { prefix: "1.0.0.0/24", rpkiStatus: "valid" } })] }),
    );
    expect(find(valid, "prefix")?.value).toBe("1.0.0.0/24, RPKI valid");
    const invalid = buildIdentity(
      ip({ sources: [src({ id: "ripestat", details: { prefix: "1.0.0.0/24", rpkiStatus: "invalid" } })] }),
    );
    expect(find(invalid, "prefix")?.value).toBe("1.0.0.0/24, RPKI invalid");
  });
});

describe("standing", () => {
  it("names a status that means the domain is going away", () => {
    expect(standing(["clientTransferProhibited", "clientHold"])).toEqual({
      value: "suspended, will not resolve",
      grave: true,
    });
  });

  it("reads the RDAP spelling of a grave status too", () => {
    expect(standing(["client hold"]).grave).toBe(true);
  });

  it("reads one lock as what is locked and by whom", () => {
    expect(standing(["client transfer prohibited"])).toEqual({
      lead: "Transfer locked",
      value: "by client",
      grave: false,
    });
  });

  it("reads all six locks as locked", () => {
    const six = ["client", "server"].flatMap((by) =>
      ["Delete", "Transfer", "Update"].map((a) => `${by}${a}Prohibited`),
    );
    expect(standing(six)).toEqual({ lead: "Locked", value: "client and server", grave: false });
  });

  it("says who holds each lock when they differ", () => {
    expect(
      standing(["clientTransferProhibited", "serverTransferProhibited", "clientUpdateProhibited"]),
    ).toEqual({
      lead: "Transfer, update locked",
      value: "transfer by client and server, update by client",
      grave: false,
    });
  });

  it("names the statuses that are not locks", () => {
    expect(standing(["active"])).toEqual({ lead: "Unlocked", value: "also active", grave: false });
    expect(standing(["clientTransferProhibited", "autoRenewPeriod"]).value).toBe(
      "by client, also auto renew period",
    );
    // Prohibited, but not one of the six locks: named, not dropped.
    expect(standing(["clientRenewProhibited"]).value).toBe("also client renew prohibited");
  });

  it("answers nothing for no statuses at all", () => {
    expect(standing([])).toEqual({ grave: false });
  });
});

describe("spfReading", () => {
  it("leads with the all qualifier and counts the rest", () => {
    expect(
      spfReading("v=spf1 ip4:1.2.3.4 ip4:5.6.7.8 ip6:2001:db8::1 include:_spf.google.com mx ~all"),
    ).toEqual({ lead: "Softfail", value: "3 addresses, 1 include, 1 other" });
  });

  it("reads each qualifier, and a bare all as pass", () => {
    expect(spfReading("v=spf1 -all")).toEqual({ lead: "Fail", value: undefined });
    expect(spfReading("v=spf1 ?all").lead).toBe("Neutral");
    expect(spfReading("v=spf1 all").lead).toBe("Pass all");
    expect(spfReading("v=spf1 +all").lead).toBe("Pass all");
  });

  it("follows a redirect when there is no all", () => {
    expect(spfReading("v=spf1 redirect=_spf.example.test")).toEqual({
      lead: "Redirect",
      value: "to _spf.example.test",
    });
  });

  it("says when there is no policy at all", () => {
    expect(spfReading("v=spf1 include:a.test include:b.test")).toEqual({
      lead: "No policy",
      value: "2 includes",
    });
  });
});

describe("dmarcReading", () => {
  it("reads the policy and the report addresses", () => {
    expect(
      dmarcReading("v=DMARC1; p=quarantine; sp=reject; rua=mailto:a@x.test,mailto:b@x.test"),
    ).toEqual({ lead: "Quarantine", value: "reports to a@x.test, b@x.test" });
  });

  it("does not mistake sp= for the policy", () => {
    expect(dmarcReading("v=DMARC1; sp=reject; p=none").lead).toBe("None");
  });

  it("says when there is no policy or no report address", () => {
    expect(dmarcReading("v=DMARC1")).toEqual({ lead: "No policy", value: "no report address" });
  });
});

describe("mailProvider", () => {
  it("names a provider every host belongs to", () => {
    expect(mailProvider(["aspmx.l.google.com", "alt1.aspmx.l.google.com."])).toBe("Google Workspace");
    expect(mailProvider(["example-test.mail.protection.outlook.com"])).toBe("Microsoft 365");
  });

  it("names nobody for a mix, an unknown host, or no hosts", () => {
    expect(mailProvider(["aspmx.l.google.com", "mx.example.test"])).toBeUndefined();
    expect(mailProvider(["smtp.google.com"])).toBeUndefined();
    expect(mailProvider([])).toBeUndefined();
  });
});

describe("caaIssuers", () => {
  it("takes the quoted authority out of a CAA line", () => {
    expect(caaIssuers(['0 issue "letsencrypt.org"', '0 issuewild "digicert.com"'])).toEqual([
      "letsencrypt.org",
      "digicert.com",
    ]);
  });
});

describe("cleanAppName", () => {
  it("drops Cloudflare's proxy instruction from the name", () => {
    expect(cleanAppName("GitHub (Do Not Inspect)")).toBe("GitHub");
  });

  it("leaves an ordinary name alone", () => {
    expect(cleanAppName("GoogleDNS")).toBe("GoogleDNS");
  });

  it("answers nothing for an empty or missing name", () => {
    expect(cleanAppName("(Do Not Inspect)")).toBeUndefined();
    expect(cleanAppName(undefined)).toBeUndefined();
  });
});

describe("domains", () => {
  it("fills the fixed list from registration and DNS", () => {
    const rec = buildIdentity(
      domain({
        registrar: "Example Registrar",
        createdAt: "2015-03-04T00:00:00Z",
        expiresAt: "2028-03-04T00:00:00Z",
        nameservers: ["ns1.test", "ns2.test"],
        resolvedIps: ["1.2.3.4"],
        dnssec: "signed",
        caa: ['0 issue "letsencrypt.org"'],
      }),
    );
    expect(find(rec, "registrar")?.value).toBe("Example Registrar");
    expect(find(rec, "created")?.value).toBe("2015-03-04");
    expect(find(rec, "expires")?.value).toBe("2028-03-04");
    expect(find(rec, "ns")?.value).toBe("ns1.test, ns2.test");
    expect(find(rec, "resolve")?.value).toBe("1.2.3.4");
    expect(find(rec, "dnssec")?.value).toBe("signed");
    expect(find(rec, "caa")?.value).toBe("letsencrypt.org");
  });

  it("leaves the dates to the timeline when asked", () => {
    const r = domain({
      registrar: "Example Registrar",
      createdAt: "2015-03-04T00:00:00Z",
      expiresAt: "2028-03-04T00:00:00Z",
    });
    const rec = buildIdentity(r, { omitDates: true });
    expect(find(rec, "created")).toBeUndefined();
    expect(find(rec, "expires")).toBeUndefined();
    expect(find(rec, "registrar")?.value).toBe("Example Registrar");
    expect(rec.fields).toHaveLength(buildIdentity(r).fields.length - 2);
  });

  it("states a name that does not resolve as a finding", () => {
    const claim = find(buildIdentity(domain({ nxdomain: true })), "resolve");
    expect(claim?.value).toBe("no such name");
    expect(claim?.notable).toBe(true);
  });

  it("treats an unknown DNSSEC posture as no answer", () => {
    expect(find(buildIdentity(domain({ dnssec: "unknown" })), "dnssec")?.absent).toBe(true);
  });

  it("reads the Cloudflare application", () => {
    const rec = buildIdentity(
      domain(undefined, {
        sources: [src({ id: "cloudflare-intel", details: { application: "GitHub (Do Not Inspect)" } })],
      }),
    );
    expect(find(rec, "application")?.value).toBe("GitHub");
  });

  it("leaves to the page what the page already shows", () => {
    // Category is the hero's class, country and rank are vitals, and the
    // subdomains have their own tile.
    const rec = buildIdentity(
      domain(
        { categories: ["Search engines"] },
        { sources: [src({ id: "tranco", details: { rank: 1234 } })], subdomains: ["a.example.test"] },
      ),
    );
    for (const key of ["category", "country", "tranco", "subs"]) expect(find(rec, key)).toBeUndefined();
  });

  it("counts certificates and names the issuer", () => {
    const rec = buildIdentity(domain(undefined, { certificates: [{ issuer: "GlobalSign", sans: [] }] }));
    expect(find(rec, "certs")?.value).toBe("GlobalSign");
    expect(find(rec, "ct")?.value).toBe("1");
  });

  it("says the certificate count is a floor when the list was cut", () => {
    const certificates = Array.from({ length: MAX_CERTS }, () => ({ issuer: "GlobalSign", sans: [] }));
    expect(find(buildIdentity(domain(undefined, { certificates })), "ct")?.value).toBe(`${MAX_CERTS}+`);
  });

  it("heads every field with its group, each group in one run", () => {
    const groups = buildIdentity(domain({})).fields.map((c) => c.group);
    expect(groups.every(Boolean)).toBe(true);
    expect([...new Set(groups)]).toEqual(["Registration", "Resolution", "Other records", "Mail", "Certificates"]);
    const runs = groups.filter((g, i) => g !== groups[i - 1]);
    expect(runs).toHaveLength(5);
  });

  it("sets lists one per line, nameservers sorted", () => {
    const ns = find(buildIdentity(domain({ nameservers: ["ns2.test", "ns1.test"] })), "ns");
    expect(ns?.lines).toEqual(["ns1.test", "ns2.test"]);
    expect(ns?.data).toBe(true);
  });

  it("reads the mail posture, with the records under the reading", () => {
    const rec = buildIdentity(
      domain({
        mx: ["alt1.aspmx.l.google.com", "aspmx.l.google.com"],
        spf: "v=spf1 include:_spf.google.com ~all",
        dmarc: "v=DMARC1; p=reject",
      }),
    );
    expect(find(rec, "mx")).toMatchObject({
      lead: "Google Workspace",
      value: "2 hosts",
      lines: ["alt1.aspmx.l.google.com", "aspmx.l.google.com"],
    });
    expect(find(rec, "spf")).toMatchObject({ lead: "Softfail", value: "1 include", raw: "v=spf1 include:_spf.google.com ~all" });
    expect(find(rec, "dmarc")).toMatchObject({ lead: "Reject", raw: "v=DMARC1; p=reject" });
  });

  it("counts one host as a host", () => {
    expect(find(buildIdentity(domain({ mx: ["aspmx.l.google.com"] })), "mx")?.value).toBe("1 host");
  });

  it("lists unknown mail hosts plainly, and an empty SPF reading as no detail", () => {
    const rec = buildIdentity(domain({ mx: ["smtp.example.test"], spf: "v=spf1 -all" }));
    expect(find(rec, "mx")).toMatchObject({ lines: ["smtp.example.test"], data: true });
    expect(find(rec, "mx")?.lead).toBeUndefined();
    expect(find(rec, "spf")?.value).toBe("");
  });

  it("reads the locks, and keeps a grave status as a finding", () => {
    expect(find(buildIdentity(domain({ statuses: ["clientTransferProhibited"] })), "standing")).toMatchObject({
      lead: "Transfer locked",
      value: "by client",
    });
    expect(find(buildIdentity(domain({ statuses: ["pendingDelete"] })), "standing")).toMatchObject({
      value: "queued for deletion",
      notable: true,
    });
  });

  it("states the allowed issuers from CAA", () => {
    expect(find(buildIdentity(domain({ caa: ['0 issue "pki.goog"'] })), "caa")?.lines).toEqual(["pki.goog"]);
  });
});

describe("files", () => {
  it("fills the fixed list from the file's own metadata", () => {
    const rec = buildIdentity(
      hash({
        fileNames: ["invoice.exe", "setup.exe"],
        fileType: "Win32 EXE",
        magic: "PE32 executable",
        fileSize: 68,
        malwareFamily: "Emotet",
        md5: "abc",
      }),
    );
    expect(find(rec, "names")?.value).toBe("invoice.exe, setup.exe");
    expect(find(rec, "format")?.value).toBe("Win32 EXE");
    expect(find(rec, "magic")?.value).toBe("PE32 executable");
    expect(find(rec, "family")?.value).toBe("Emotet");
    expect(find(rec, "md5")?.value).toBe("abc");
    expect(find(rec, "size")?.absent).toBeUndefined();
  });

  it("separates an unsigned file from one whose signature failed", () => {
    expect(find(buildIdentity(hash({ signed: true })), "signed")?.value).toBe("yes");
    const forged = find(buildIdentity(hash({ signer: "Acme Ltd", signed: false })), "signed");
    expect(forged?.value).toBe("no");
    expect(forged?.notable).toBe(true);
    // Unsigned with nothing claimed has no signature to check at all.
    expect(find(buildIdentity(hash({ signed: false })), "signed")?.absent).toBe(true);
  });

  // "Unsigned" is what no report means, so it is a reading of the panel, not
  // a fact one source stated: the pending page must not show it early.
  it("marks the signature vital inferred only when no source reported one", () => {
    const sig = (ctx: Parameters<typeof hash>[0]) =>
      buildIdentity(hash(ctx)).vitals.find((v) => v.key === "signature");
    expect(sig({})?.inferred).toBe(true);
    expect(sig({ signed: false })?.inferred).toBeUndefined();
    expect(sig({ signed: true, signer: "Microsoft Corporation" })?.inferred).toBeUndefined();
  });

  it("groups a submission count so a seven-figure tally is readable", () => {
    // EICAR has been submitted over a million times; "1163351" is a wall.
    const rec = buildIdentity(hash({ firstSeen: "2006-05-22T00:00:00Z", timesSubmitted: 1163351 }));
    expect(find(rec, "first")?.value).toBe("2006-05-22");
    expect(find(rec, "submissions")?.value).toBe("1,163,351");
  });

  it("leaves first and last seen to the timeline when asked", () => {
    const rec = buildIdentity(
      hash({ firstSeen: "2006-05-22T00:00:00Z", lastSeen: "2026-01-01T00:00:00Z" }),
      { omitDates: true },
    );
    expect(find(rec, "first")).toBeUndefined();
    expect(find(rec, "last")).toBeUndefined();
  });

  it("names every YARA rule that matched, deduped", () => {
    const rec = buildIdentity(
      hash(undefined, [
        src({ id: "yaraify", details: { yaraRules: ["malw_eicar", "malw_eicar", "test_rule"] } }),
      ]),
    );
    expect(find(rec, "yara")?.value).toBe("malw_eicar, test_rule");
  });

  it("lists the imported libraries", () => {
    const rec = buildIdentity(hash({ importedDlls: [{ name: "KERNEL32.dll" }, { name: "WS2_32.dll" }] }));
    expect(find(rec, "imports")?.value).toBe("KERNEL32.dll, WS2_32.dll");
  });
});

// ------------------------------------------------------------ vitals

const vital = (rec: IdentityRecord, key: string) => rec.vitals.find((s) => s.key === key);
const slots = (rec: IdentityRecord) => rec.vitals.map((s) => s.key);

describe("splitAsn", () => {
  it("pulls the number out of ip-api's packed field", () => {
    // ip-api returns "AS48090 TECHOFF SRV LIMITED" in one string, and only the
    // number is short enough to be a headline.
    expect(splitAsn("AS48090 TECHOFF SRV LIMITED", undefined)).toEqual({
      number: "AS48090",
      holder: "TECHOFF SRV LIMITED",
    });
  });

  it("falls back to the separate org when the packed string is bare", () => {
    expect(splitAsn("AS15169", "Google LLC")).toEqual({
      number: "AS15169",
      holder: "Google LLC",
    });
  });

  it("reports no number when there is none to find", () => {
    expect(splitAsn(undefined, "Google LLC").number).toBeUndefined();
    expect(splitAsn("", undefined)).toEqual({ number: undefined, holder: undefined });
  });
});

describe("typeWord", () => {
  it("names the loudest kind of connection in one word", () => {
    expect(typeWord(ip({ geo: { isProxy: true, isHosting: true } }))).toBe("Anonymizer");
    expect(typeWord(ip({ geo: { isMobile: true, isHosting: true } }))).toBe("Mobile network");
    expect(typeWord(ip({ geo: { isHosting: true } }))).toBe("Hosting");
  });

  it("says unknown when nothing classified the address", () => {
    // It used to say "Residential" here, which is a guess wearing the clothes
    // of a fact: no geo provider answered, so nothing established that this is
    // an end-user line. The heading above this cell already said "Unknown
    // type" for the same input, and that was the honest half of the pair.
    expect(typeWord(ip())).toBe("Unknown");
  });

  it("reaches the evidence rungs, not just the geo flags", () => {
    expect(
      typeWord(
        ip({
          geo: { isHosting: true },
          sources: [
            src({ id: "reverse-ip", details: { domainCount: 500, atCeiling: true } }),
            src({ id: "cloud-range", details: { provider: "Cloudflare" } }),
          ],
        }),
      ),
    ).toBe("Front door");
  });
});

describe("signatureVital", () => {
  it("separates unsigned from a signature that does not check out", () => {
    // Opposite facts: one file nobody claims, one file claiming a publisher it
    // cannot prove.
    expect(signatureVital(true, "Microsoft Corporation")).toEqual({
      value: "Signed",
      sub: "Microsoft Corporation",
    });
    expect(signatureVital(false, "Acme Ltd")).toEqual({
      value: "Bad signature",
      sub: "claims Acme Ltd",
    });
    expect(signatureVital(false, undefined).value).toBe("Unsigned");
    expect(signatureVital(undefined, undefined).value).toBe("Unsigned");
  });
});

describe("the vitals strip", () => {
  it("keeps the same three slots in the same order whether or not there is data", () => {
    // The strip is read by position, so a missing fact has to hold its place.
    const empty = buildIdentity(ip());
    const full = buildIdentity(
      ip({
        geo: { reverse: "dns.google", asn: "AS15169 GOOGLE", isHosting: true },
        geoResolution: geoRes("United States", "US", "Mountain View"),
      }),
    );
    expect(slots(empty)).toEqual(["country", "network", "name"]);
    expect(slots(empty)).toEqual(slots(full));
  });

  it("says what is missing in the slot's own words", () => {
    const rec = buildIdentity(ip());
    expect(vital(rec, "country")?.value).toBe("Not located");
    expect(vital(rec, "network")?.value).toBe("No AS on record");
    expect(vital(rec, "name")?.value).toBe("No reverse name");
    expect(vital(rec, "country")?.absent).toBe(true);
  });

  it("leaves the prefix to the record", () => {
    // The strip shows no labels, and a bare CIDR is the one value that needs
    // one. The record below still carries it as the announced prefix.
    const rec = buildIdentity(
      ip({ sources: [src({ id: "ripestat", details: { prefix: "104.21.48.0/20", asns: [13335] } })] }),
    );
    expect(vital(rec, "prefix")).toBeUndefined();
  });

  it("puts the city, the region and a registry conflict under the country", () => {
    const rec = buildIdentity(
      ip({
        geoResolution: {
          ...geoRes("The Netherlands", "NL", "Amsterdam"),
          region: resolved("North Holland", ["a"]),
        },
        sources: [src({ id: "rdap-ip", details: { allocationCountry: "AD" } })],
      }),
    );
    const country = vital(rec, "country");
    expect(country?.value).toBe("The Netherlands");
    expect(country?.sub).toBe("Amsterdam, North Holland, registry says Andorra");
    expect(country?.countryCode).toBe("NL");
  });

  it("does not caption a city-state with its own name", () => {
    const rec = buildIdentity(ip({ geo: { country: "Singapore", city: "Singapore", region: "Singapore" } }));
    expect(vital(rec, "country")?.value).toBe("Singapore");
    expect(vital(rec, "country")?.sub).toBeUndefined();
  });

  it("says a city and region that share a name once", () => {
    const rec = buildIdentity(ip({ geo: { country: "Russia", city: "Moscow", region: "Moscow" } }));
    expect(vital(rec, "country")?.sub).toBe("Moscow");
  });

  it("headlines the AS number, quiets the AS, and captions the holder", () => {
    const rec = buildIdentity(ip({ geo: { asn: "AS48090 TECHOFF SRV LIMITED" } }));
    expect(vital(rec, "network")).toMatchObject({
      value: "AS48090",
      sub: "TECHOFF SRV LIMITED",
      quiet: { lead: "AS" },
    });
  });

  it("headlines the registered domain and captions the host part", () => {
    const rec = buildIdentity(ip({ geo: { reverse: "host-80-183-142-206.pool80183.interbusiness.it" } }));
    expect(vital(rec, "name")).toMatchObject({
      value: "interbusiness.it",
      sub: "host-80-183-142-206.pool80183.",
      quiet: { tail: ".it" },
    });
  });

  it("keeps a two-part suffix together as the quiet tail", () => {
    const rec = buildIdentity(ip({ geo: { reverse: "cpc1-lond.bbc.co.uk." } }));
    expect(vital(rec, "name")).toMatchObject({ value: "bbc.co.uk", sub: "cpc1-lond.", quiet: { tail: ".co.uk" } });
  });

  it("has no caption when the reverse name is itself the registered domain", () => {
    const rec = buildIdentity(ip({ geo: { reverse: "dns.google" } }));
    expect(vital(rec, "name")?.value).toBe("dns.google");
    expect(vital(rec, "name")?.sub).toBeUndefined();
  });

  it("shows a reverse name it cannot parse as it is", () => {
    const rec = buildIdentity(ip({ geo: { reverse: "localhost" } }));
    expect(vital(rec, "name")).toMatchObject({ value: "localhost" });
    expect(vital(rec, "name")?.quiet).toBeUndefined();
  });

  it("gives a domain its own three slots", () => {
    const rec = buildIdentity(
      domain(
        {
          categories: ["Education & reference", "Reference materials"],
          registrar: "MarkMonitor Inc.",
          createdAt: "2001-01-13T00:00:00Z",
          ageDays: 9414,
        },
        {
          geoResolution: geoRes("United States", "US", "San Francisco"),
          sources: [src({ id: "tranco", details: { rank: 30 } })],
        },
      ),
    );
    // Age, not category: the hero's class is already the category.
    expect(slots(rec)).toEqual(["country", "age", "reach"]);
    expect(vital(rec, "country")?.sub).toBe("San Francisco");
    expect(vital(rec, "age")).toMatchObject({
      value: "25 years",
      quiet: { tail: " years" },
      sub: "registered 2001-01-13, MarkMonitor Inc.",
    });
    expect(vital(rec, "reach")).toMatchObject({ value: "Rank 30", quiet: { lead: "Rank " } });
  });

  it("ages a domain with no registration details behind the count", () => {
    const rec = buildIdentity(domain({ ageDays: 3 }));
    expect(vital(rec, "age")).toMatchObject({ value: "3 days", sub: undefined });
  });

  it("captions a domain's city-state with nothing", () => {
    const rec = buildIdentity(domain({}, { geoResolution: geoRes("Singapore", "SG", "Singapore") }));
    expect(vital(rec, "country")?.sub).toBeUndefined();
  });

  it("calls an unranked domain unranked rather than unknown", () => {
    // Being outside the top million is a fact about the domain, not a gap in
    // what we asked.
    const rec = buildIdentity(domain({}));
    expect(vital(rec, "reach")).toMatchObject({
      value: "Unranked",
      sub: "outside the Tranco top million",
      absent: true,
    });
    expect(vital(rec, "age")).toMatchObject({
      value: "Unknown",
      sub: "no registration date",
      absent: true,
    });
  });

  it("gives a hash its own four slots", () => {
    const rec = buildIdentity(
      hash({
        malwareFamily: "WannaCry",
        threatLabel: "ransomware.wannacry",
        firstSeen: "2017-05-12T00:00:00Z",
        lastSeen: "2026-09-01T00:00:00Z",
        fileType: "Win32 EXE",
        magic: "PE32 executable (GUI) Intel 80386",
        fileSize: 3_514_368,
        signed: false,
      }),
    );
    // The family headlines the hero now, so the freed slot carries first seen:
    // the fact that separates a sample the world met this morning from one it
    // has known for years, and which lived only in the ledger below.
    expect(slots(rec)).toEqual(["seen", "format", "size", "signature"]);
    expect(vital(rec, "seen")).toMatchObject({ value: "2017-05-12", sub: "last 2026-09-01" });
    expect(vital(rec, "size")).toMatchObject({ value: "3.4 MB", sub: "3,514,368 bytes" });
    expect(vital(rec, "signature")?.value).toBe("Unsigned");
  });

  it("never draws the signature slot as absent", () => {
    // "Unsigned" is what a missing signature means; drawing it quiet would say
    // the question was not asked.
    expect(vital(buildIdentity(hash({})), "signature")?.absent).toBeUndefined();
    expect(vital(buildIdentity(hash({})), "seen")?.value).toBe("Never recorded");
  });

  it("drops last seen when it is the same day", () => {
    const rec = buildIdentity(hash({ firstSeen: "2026-09-01T00:00:00Z", lastSeen: "2026-09-01T09:00:00Z" }));
    expect(vital(rec, "seen")?.sub).toBeUndefined();
  });
});

describe("markParts", () => {
  it("splits the quiet lead and tail off the headline", () => {
    expect(markParts({ value: "AS3269", quiet: { lead: "AS" } })).toEqual([
      { text: "AS", quiet: true },
      { text: "3269" },
    ]);
    expect(markParts({ value: "interbusiness.it", quiet: { tail: ".it" } })).toEqual([
      { text: "interbusiness" },
      { text: ".it", quiet: true },
    ]);
  });

  it("is one plain run when nothing is quiet", () => {
    expect(markParts({ value: "Italy" })).toEqual([{ text: "Italy" }]);
  });

  it("ignores a quiet run the value does not carry", () => {
    expect(markParts({ value: "3269", quiet: { lead: "AS", tail: ".it" } })).toEqual([{ text: "3269" }]);
  });

  it("never quiets the whole value", () => {
    expect(markParts({ value: "AS", quiet: { lead: "AS" } })).toEqual([{ text: "AS" }]);
    expect(markParts({ value: ".it", quiet: { tail: ".it" } })).toEqual([{ text: ".it" }]);
  });
});

describe("identity — remaining fields", () => {
  it("keeps a malformed country code as written", () => {
    expect(countryName("!!")).toBe("!!");
  });

  it("names the organisation only when it adds to the provider and the network", () => {
    const org = (geo: CheckResult["geo"]) => find(buildIdentity(ip({ geo })), "org");
    expect(org({ org: "Acme", isp: "Acme" })?.absent).toBe(true);
    expect(org({ org: "Acme", asnOrg: "Acme" })?.absent).toBe(true);
    expect(org({ org: "Acme Labs", isp: "Acme", asnOrg: "AS1 Acme" })?.value).toBe("Acme Labs");
  });

  it("lists the software Shodan saw, with a version when it has one", () => {
    const rec = buildIdentity(
      ip({
        sources: [
          src({
            id: "shodan-internetdb",
            details: { cpes: ["cpe:/a:nginx:nginx:1.25.3", "cpe:/a:openbsd:openssh"] },
          }),
        ],
      }),
    );
    expect(find(rec, "software")?.value).toMatch(/nginx 1\.25\.3/i);
  });
});

describe("caaIssuers — unquoted records", () => {
  it("takes the last word when the authority is not quoted", () => {
    expect(caaIssuers(["0 issue letsencrypt.org", '0 issue ";"'])).toEqual(["letsencrypt.org"]);
  });
});

describe("longestRun", () => {
  it("measures the longest word, breaking at spaces and after dots", () => {
    expect(longestRun([{ value: "Singapore" }, { value: "MarkMonitor Inc." }, { value: "Rank 31" }])).toBe(11);
    expect(longestRun([{ value: "host.interbusiness.it" }])).toBe("interbusiness.".length);
  });

  it("keeps a hyphenated run whole", () => {
    expect(longestRun([{ value: "2020-07-15" }, { value: "EXE" }])).toBe(10);
  });

  it("is at least one, even for an empty strip", () => {
    expect(longestRun([])).toBe(1);
    expect(longestRun([{ value: "" }])).toBe(1);
  });
});
