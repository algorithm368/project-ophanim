import { describe, expect, it } from "vitest";
import { prepareCheck, readInput, STREAM_INACTIVITY_MS } from "./lookup";
import { PER_SOURCE_TIMEOUT_MS } from "@/lib/ti/orchestrate";
import { sources as ipSources } from "@/lib/ti/registry";
import { domainSources } from "@/lib/ti/domain/registry";
import { hashSources } from "@/lib/ti/hash/registry";

describe("readInput", () => {
  // A connection log names the service as well as the host. Reputation belongs
  // to the address, so the port is dropped rather than refused.
  it("looks up the address in an address:port paste", () => {
    expect(prepareCheck(readInput("1.1.1[.]1:8080"))).toMatchObject({
      kind: "lookup",
      detected: "ip",
      canonical: "1.1.1.1",
    });
  });

  it("leaves an IPv6 address alone", () => {
    expect(readInput("2606:4700:4700::1111")).toBe("2606:4700:4700::1111");
  });
});

describe("STREAM_INACTIVITY_MS", () => {
  // When only the slowest source is still out, the stream is silent for as long
  // as that source may take. Giving up sooner throws away every other answer.
  it("outlasts the slowest source on every panel", () => {
    const slowest = Math.max(
      ...[...ipSources, ...domainSources, ...hashSources].map(
        (s) => s.meta.timeoutMs ?? PER_SOURCE_TIMEOUT_MS,
      ),
    );
    expect(STREAM_INACTIVITY_MS).toBeGreaterThan(slowest);
  });
});
