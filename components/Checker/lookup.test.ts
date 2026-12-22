import { describe, expect, it } from "vitest";
import { STREAM_INACTIVITY_MS } from "./lookup";
import { PER_SOURCE_TIMEOUT_MS } from "@/lib/ti/orchestrate";
import { sources as ipSources } from "@/lib/ti/registry";
import { domainSources } from "@/lib/ti/domain/registry";
import { hashSources } from "@/lib/ti/hash/registry";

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
