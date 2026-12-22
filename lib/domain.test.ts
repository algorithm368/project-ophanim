import { describe, expect, it } from "vitest";
import { parseDomain } from "@/lib/domain";

describe("parseDomain", () => {
  it("parses a plain registrable domain", () => {
    const r = parseDomain("google.com");
    expect(r?.domain).toBe("google.com");
    expect(r?.registrable).toBe("google.com");
    expect(r?.labels).toEqual(["google", "com"]);
    expect(r?.isReserved).toBe(false);
  });

  it("lowercases the hostname", () => {
    expect(parseDomain("GOOGLE.COM")?.domain).toBe("google.com");
  });

  it("extracts the hostname from a pasted URL", () => {
    const r = parseDomain("https://www.google.com/search?q=x");
    expect(r?.domain).toBe("www.google.com");
    expect(r?.registrable).toBe("google.com");
  });

  it("strips a trailing root dot and a port", () => {
    expect(parseDomain("google.com.")?.domain).toBe("google.com");
    expect(parseDomain("google.com:8080")?.domain).toBe("google.com");
  });

  it("keeps three labels for known multi-level public suffixes", () => {
    expect(parseDomain("bbc.co.uk")?.registrable).toBe("bbc.co.uk");
    expect(parseDomain("www.bbc.co.uk")?.registrable).toBe("bbc.co.uk");
  });

  it.each([
    ["login.evil-bank.com.ar", "evil-bank.com.ar"],
    ["a.evil.co.il", "evil.co.il"],
    ["evil.com.co", "evil.com.co"],
    ["evil.com.ua", "evil.com.ua"],
    ["a.evil.web.id", "evil.web.id"],
    ["www.unit.mi.th", "unit.mi.th"],
    ["www.agency.go.th", "agency.go.th"],
  ])("does not take the country suffix of %s for the domain", (input, registrable) => {
    expect(parseDomain(input)?.registrable).toBe(registrable);
  });

  it("does not read a generic label as a suffix outside country domains", () => {
    expect(parseDomain("a.co.com")?.registrable).toBe("co.com");
    expect(parseDomain("www.bit.ly")?.registrable).toBe("bit.ly");
    expect(parseDomain("com.ar")?.registrable).toBe("com.ar");
  });

  it("reduces a subdomain to its registrable apex", () => {
    expect(parseDomain("mail.corp.google.com")?.registrable).toBe("google.com");
  });

  it("accepts punycode TLDs", () => {
    expect(parseDomain("example.xn--p1ai")).not.toBeNull();
  });

  it.each([
    ["1.2.3.4"], // IP literal belongs to the IP checker
    ["localhost"], // single label
    ["exa_mple.com"], // illegal label char
    ["-bad.com"], // leading hyphen
    ["google.123"], // numeric TLD
    [""],
  ])("rejects %s", (input) => {
    expect(parseDomain(input)).toBeNull();
  });

  it("reads a name typed in its own script as punycode", () => {
    expect(parseDomain("München.de")?.domain).toBe("xn--mnchen-3ya.de");
    expect(parseDomain("münchen.de:8080")?.domain).toBe("xn--mnchen-3ya.de");
    expect(parseDomain("สวัสดี")).toBeNull();
    expect(parseDomain("not a näme.de")).toBeNull();
  });

  it("marks reserved special-use names", () => {
    expect(parseDomain("foo.test")?.isReserved).toBe(true);
    expect(parseDomain("service.onion")?.isReserved).toBe(true);
    expect(parseDomain("example.com")?.isReserved).toBe(true);
  });
});

describe("parseDomain — awkward input", () => {
  it("reads a schemeless path and an address with userinfo", () => {
    expect(parseDomain("evil.example/login")?.domain).toBe("evil.example");
    expect(parseDomain("user@evil.example")?.domain).toBe("evil.example");
  });

  it("falls back to the text before the first slash when it is not a URL", () => {
    expect(parseDomain("a b.example/x")).toBeNull();
    expect(parseDomain("http://[x/evil.example")).toBeNull();
  });

  it("rejects input that strips down to nothing", () => {
    expect(parseDomain(".")).toBeNull();
    expect(parseDomain(":443")).toBeNull();
  });
});
