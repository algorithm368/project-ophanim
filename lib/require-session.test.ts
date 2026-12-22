import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `requireSession` imports `@/auth` lazily, and `@/auth` boots Auth.js, which
// reaches for `next/server` and does not resolve under Vitest. Mocking the
// module keeps this a pure unit test: what is under test is the decision, not
// Auth.js's session parsing.
const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock("@/auth", () => ({ auth: authMock }));

const { requireSession } = await import("@/lib/require-session");

describe("requireSession", () => {
  beforeEach(() => {
    authMock.mockReset();
  });

  it("lets a signed-in caller through", async () => {
    authMock.mockResolvedValue({ user: { email: "someone@example.com" } });
    expect(await requireSession()).toBeNull();
  });

  it("refuses when there is no session at all", async () => {
    authMock.mockResolvedValue(null);

    const refusal = await requireSession();
    expect(refusal).toBeInstanceOf(Response);
    expect(refusal?.status).toBe(401);
    await expect(refusal?.json()).resolves.toEqual({ error: "Unauthorized" });
  });

  // A session object with no user is not a signed-in caller. Checking only for
  // the session's presence would let this through.
  it("refuses a session carrying no user", async () => {
    authMock.mockResolvedValue({});
    expect((await requireSession())?.status).toBe(401);
  });
});

describe("requireSession with the service token", () => {
  const TOKEN = "t".repeat(64);
  const request = (path: string, token: string) =>
    new Request(`https://ophanim.example${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });

  beforeEach(() => {
    authMock.mockReset();
    authMock.mockResolvedValue(null);
    vi.stubEnv("SERVICE_API_TOKEN", TOKEN);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("lets the token through on an indicator check", async () => {
    expect(await requireSession(request("/api/check", TOKEN))).toBeNull();
  });

  it("refuses a wrong token", async () => {
    const refusal = await requireSession(request("/api/check", "x".repeat(64)));
    expect(refusal?.status).toBe(401);
  });

  it("refuses the token on a route that is not an indicator check", async () => {
    const refusal = await requireSession(request("/api/research", TOKEN));
    expect(refusal?.status).toBe(401);
  });
});

describe("requireSession under next dev", () => {
  it("waves every caller through, as the proxy does", async () => {
    vi.stubEnv("NODE_ENV", "development");
    try {
      expect(await requireSession()).toBeNull();
      expect(authMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
