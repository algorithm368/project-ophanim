import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { getHistory, recordHistory, checkHash } = vi.hoisted(() => ({
  getHistory: vi.fn(async () => []),
  recordHistory: vi.fn(async () => null),
  checkHash: vi.fn(async () => ({ sources: [], riskScore: 0, verdict: "clean", checkedAt: "" })),
}));
vi.mock("@/lib/ti/history", () => ({ getHistory, recordHistory, MAX_SNAPSHOTS: 30 }));
vi.mock("@/lib/ti/health-store", () => ({ recordHealth: vi.fn() }));
vi.mock("@/lib/ti/hash/check", () => ({ checkHash }));
vi.mock("@/lib/ti/cache", () => ({
  getCachedHashResult: async () => null,
  setCachedHashResult: async () => {},
}));
vi.mock("@/lib/require-session", () => ({ requireSession: async () => null }));

import { GET } from "@/app/api/check-hash/route";

beforeEach(() => vi.clearAllMocks());

// The key was once "[object Object]" for every hash, so all files shared one
// timeline and /check/<hash>, which reads by digest, found none.
it("keeps each file's history under its own digest", async () => {
  const md5 = "a".repeat(32);
  const sha256 = "b".repeat(64);
  for (const hash of [md5, sha256]) {
    await GET(new NextRequest(`http://localhost/api/check-hash?hash=${hash}`));
  }
  expect(getHistory.mock.calls).toEqual([["hash", md5], ["hash", sha256]]);
  expect(recordHistory.mock.calls.map((c: unknown[]) => c[1])).toEqual([md5, sha256]);
  expect(checkHash.mock.calls.map((c: unknown[]) => c[1])).toEqual(["md5", "sha256"]);
});
