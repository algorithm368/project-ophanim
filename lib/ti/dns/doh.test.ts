import { afterEach, describe, expect, it, vi } from "vitest";
import {
  answers,
  dohQuery,
  DnsFailure,
  orNull,
  resolveA,
  UNFILTERED_RESOLVERS,
  type DohResponse,
} from "./doh";
import { getJson } from "../http";

vi.mock("../http", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../http")>();
  return { ...actual, getJson: vi.fn() };
});

describe("answers", () => {
  it("returns the answer data values, trailing dot stripped", () => {
    const res: DohResponse = {
      Answer: [
        { name: "example.com", type: 1, data: "1.2.3.4" },
        { name: "example.com", type: 1, data: "5.6.7.8" },
      ],
    };
    expect(answers(res)).toEqual(["1.2.3.4", "5.6.7.8"]);
  });

  it("handles null / empty responses", () => {
    expect(answers(null)).toEqual([]);
    expect(answers({})).toEqual([]);
  });
});

describe("dohQuery", () => {
  const signal = new AbortController().signal;
  const reply = (data: DohResponse | null, status = 200) =>
    vi.mocked(getJson).mockResolvedValue({ ok: status < 400, status, data, text: "" });
  const ask = (type: Parameters<typeof dohQuery>[2]) =>
    dohQuery("https://r.test/dns-query", "www.example.com", type, signal);
  afterEach(() => vi.mocked(getJson).mockReset());

  // An aliased name answers every query with its CNAME first. Kept, the alias
  // reads as a mail host, an IPv6 address or an IP.
  it("keeps only records of the type it asked for", async () => {
    const alias = { name: "www.example.com", type: 5, data: "example.com." };
    reply({ Status: 0, Answer: [alias, { type: 15, data: "10 mx.example.com." }] });
    expect(answers(await ask("MX"))).toEqual(["10 mx.example.com"]);
    reply({ Status: 0, Answer: [alias] });
    expect(answers(await ask("AAAA"))).toEqual([]);
    expect(answers(await ask("CNAME"))).toEqual(["example.com"]);
  });

  it("drops the DNSSEC signature that rides along with do=1", async () => {
    reply({
      Status: 0,
      Answer: [
        { type: 1, data: "104.16.132.229" },
        { type: 46, data: "A ECDSAP256SHA256 2 300 ..." },
      ],
    });
    expect(answers(await ask("A"))).toEqual(["104.16.132.229"]);
  });

  it("returns NXDOMAIN as an answer", async () => {
    reply({ Status: 3 });
    expect(await ask("A")).toEqual({ Status: 3 });
  });

  it("throws when the resolver could not answer, instead of reading it as empty", async () => {
    reply({ Status: 2 });
    await expect(ask("A")).rejects.toThrow("DNS lookup failed (SERVFAIL)");
    reply({ Status: 5 });
    await expect(ask("A")).rejects.toThrow("DNS lookup failed (status 5)");
    reply(null, 503);
    await expect(ask("A")).rejects.toThrow("DNS lookup failed (HTTP 503)");
    reply(null);
    await expect(ask("A")).rejects.toBeInstanceOf(DnsFailure);
  });
});

describe("orNull", () => {
  it("passes an answer through and turns a DNS failure into null", async () => {
    expect(await orNull(Promise.resolve(1))).toBe(1);
    expect(await orNull(Promise.reject(new DnsFailure("SERVFAIL")))).toBeNull();
  });

  it("still throws a timeout", async () => {
    await expect(orNull(Promise.reject(new DOMException("t", "TimeoutError")))).rejects.toThrow("t");
  });
});

describe("resolveA", () => {
  afterEach(() => {
    vi.mocked(getJson).mockReset();
  });

  it("filters out a CNAME record riding along with the final A record", async () => {
    vi.mocked(getJson).mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        Status: 0,
        Answer: [
          { name: "www.example.com", type: 5, data: "example.com." },
          { name: "example.com", type: 1, data: "93.184.216.34" },
        ],
      },
    } as Awaited<ReturnType<typeof getJson>>);

    expect(await resolveA("www.example.com", new AbortController().signal)).toEqual([
      "93.184.216.34",
    ]);
  });

  it("returns [] rather than a hostname when only a CNAME answers", async () => {
    vi.mocked(getJson).mockResolvedValue({
      ok: true,
      status: 200,
      data: { Status: 0, Answer: [{ name: "www.example.com", type: 5, data: "example.com." }] },
    } as Awaited<ReturnType<typeof getJson>>);

    expect(await resolveA("www.example.com", new AbortController().signal)).toEqual([]);
  });
});

describe("UNFILTERED_RESOLVERS", () => {
  it("includes the known-good anchors", () => {
    expect(UNFILTERED_RESOLVERS.cloudflare).toContain("cloudflare-dns.com");
    expect(UNFILTERED_RESOLVERS.google).toContain("dns.google");
    expect(UNFILTERED_RESOLVERS.rethinkdns).toContain("rethinkdns.com");
    expect(UNFILTERED_RESOLVERS["dns.sb"]).toContain("dns.sb");
  });

  it("lists at least two https endpoints and no bare-http", () => {
    const urls = Object.values(UNFILTERED_RESOLVERS);
    expect(urls.length).toBeGreaterThanOrEqual(2);
    for (const url of urls) expect(url.startsWith("https://")).toBe(true);
  });
});

describe("dohQuery / answers / resolveA — remaining shapes", () => {
  const signal = new AbortController().signal;
  afterEach(() => vi.mocked(getJson).mockReset());

  it("asks without the DO bit unless told to", async () => {
    vi.mocked(getJson).mockResolvedValue({ ok: true, status: 200, text: "", data: { Status: 0 } });
    await dohQuery("https://r.test/dns-query", "plain.test", "MX", signal);
    expect(vi.mocked(getJson).mock.calls[0][0]).toBe("https://r.test/dns-query?name=plain.test&type=MX");
  });

  it("keeps an answer that carries no type", () => {
    expect(answers({ Status: 0, Answer: [{ data: "x.test." }] } as DohResponse)).toEqual(["x.test"]);
  });

  it("returns nothing when the resolver gave no answer section", async () => {
    vi.mocked(getJson).mockResolvedValue({ ok: true, status: 200, text: "", data: { Status: 3 } });
    expect(await resolveA("nx.test", signal)).toEqual([]);
  });
});
