import { describe, expect, it } from "vitest";
import type { SourceResult, SourceStatus } from "@/lib/ti/types";
import { detectorBars, detectorCounts } from "@/lib/ti/detector-bars";

function src(
  id: string,
  status: SourceStatus,
  extra: Partial<SourceResult> = {},
  weight = 1,
): SourceResult {
  return {
    source: { id, name: id.toUpperCase(), weight },
    status,
    enabled: true,
    durationMs: 1,
    ...extra,
  } as SourceResult;
}

describe("detectorBars", () => {
  it("keeps only sources that can move the score", () => {
    const bars = detectorBars([src("vt", "ok", { score: 0 }), src("geo", "ok", { score: 0 }, 0)]);
    expect(bars.map((b) => b.id)).toEqual(["vt"]);
  });

  it("reads a listing or a score at the flag line as flagged", () => {
    const bars = detectorBars([
      src("low", "ok", { score: 39 }),
      src("line", "ok", { score: 40 }),
      src("listed", "ok", { score: 5, malicious: true }),
    ]);
    expect(Object.fromEntries(bars.map((b) => [b.id, b.kind]))).toEqual({
      low: "clean",
      line: "flagged",
      listed: "flagged",
    });
  });

  it("keeps a failure and a source that cannot answer apart, both without a score", () => {
    const bars = detectorBars([
      src("down", "error", { score: 80 }),
      src("slow", "timeout"),
      src("quota", "rate_limited"),
      src("unsupported", "skipped"),
    ]);
    expect(bars.map((b) => [b.id, b.kind, b.score])).toEqual([
      ["down", "failed", null],
      ["slow", "failed", null],
      ["quota", "failed", null],
      ["unsupported", "n/a", null],
    ]);
  });

  // "We have never seen this file" is not "we looked and it is fine".
  it("does not count an answer without a score as clean", () => {
    const bars = detectorBars([src("unseen", "ok"), src("listed", "ok", { malicious: true })]);
    expect(bars.map((b) => [b.id, b.kind, b.score])).toEqual([
      ["listed", "flagged", 0],
      ["unseen", "no verdict", null],
    ]);
  });

  it("orders by kind, then loudest first", () => {
    const bars = detectorBars([
      src("na", "skipped"),
      src("silent", "ok"),
      src("quiet", "ok", { score: 0 }),
      src("clean", "ok", { score: 20 }),
      src("fail", "error"),
      src("mild", "ok", { score: 50 }),
      src("loud", "ok", { score: 100 }),
    ]);
    expect(bars.map((b) => b.id)).toEqual(["loud", "mild", "clean", "quiet", "silent", "fail", "na"]);
  });
});

describe("detectorCounts", () => {
  it("counts each kind in order and leaves out the empty ones", () => {
    const bars = detectorBars([
      src("a", "skipped"),
      src("b", "ok", { score: 90 }),
      src("c", "ok", { score: 0 }),
      src("d", "ok", { score: 0 }),
    ]);
    expect(detectorCounts(bars)).toEqual([
      { kind: "flagged", count: 1 },
      { kind: "clean", count: 2 },
      { kind: "n/a", count: 1 },
    ]);
  });
});
