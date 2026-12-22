import { afterEach, describe, expect, it, vi } from "vitest";
import { hasServiceToken, isServiceRequest } from "@/lib/service-token";

const TOKEN = "a".repeat(64);
const bearer = (t: string) => new Headers({ authorization: `Bearer ${t}` });

describe("hasServiceToken", () => {
  it("accepts the configured token", () => {
    expect(hasServiceToken(bearer(TOKEN), TOKEN)).toBe(true);
  });

  it("refuses a wrong token of the same length", () => {
    expect(hasServiceToken(bearer("b".repeat(64)), TOKEN)).toBe(false);
  });

  it("refuses a prefix of the token", () => {
    expect(hasServiceToken(bearer(TOKEN.slice(0, 40)), TOKEN)).toBe(false);
  });

  it("refuses when no header is sent", () => {
    expect(hasServiceToken(new Headers(), TOKEN)).toBe(false);
  });

  it("refuses another scheme", () => {
    expect(
      hasServiceToken(new Headers({ authorization: `Basic ${TOKEN}` }), TOKEN),
    ).toBe(false);
  });

  // Unset or empty must open nothing, or "Bearer " plus nothing would match.
  it("opens nothing when the token is unset or empty", () => {
    expect(hasServiceToken(bearer(""), undefined)).toBe(false);
    expect(hasServiceToken(new Headers({ authorization: "Bearer " }), "")).toBe(
      false,
    );
  });

  it("opens nothing when the configured token is too short", () => {
    expect(hasServiceToken(bearer("short"), "short")).toBe(false);
  });
});

describe("isServiceRequest", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("opens the three indicator checks", () => {
    vi.stubEnv("SERVICE_API_TOKEN", TOKEN);
    for (const path of ["/api/check", "/api/check-domain", "/api/check-hash"]) {
      expect(isServiceRequest(path, bearer(TOKEN))).toBe(true);
    }
  });

  it("opens no other route, and no page", () => {
    vi.stubEnv("SERVICE_API_TOKEN", TOKEN);
    for (const path of [
      "/api/scan-url",
      "/api/research",
      "/api/geo",
      "/api/sources",
      "/",
      "/api/check/x",
    ]) {
      expect(isServiceRequest(path, bearer(TOKEN))).toBe(false);
    }
  });
});
