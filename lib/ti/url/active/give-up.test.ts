import { describe, expect, it } from "vitest";
import { GIVE_UP_AFTER_MS, giveUpOnStale } from "./give-up";
import type { ActiveScan } from "./types";

const AT = "2026-12-22T00:00:00.000Z";
const after = (ms: number) => Date.parse(AT) + ms;
const scan = (over: Partial<ActiveScan> = {}): ActiveScan => ({
  target: "http://evil.example/",
  engine: "urlscan",
  status: "running",
  uuid: "u",
  ...over,
});

describe("giveUpOnStale", () => {
  it("leaves a scan running until the limit", () => {
    const scans = [scan()];
    expect(giveUpOnStale(scans, AT, after(GIVE_UP_AFTER_MS))).toBe(scans);
  });

  it("fails what is still running past it, and says why when it knows", () => {
    const done = scan({ status: "done" });
    const out = giveUpOnStale([scan(), scan({ error: "HTTP 401" }), done], AT, after(GIVE_UP_AFTER_MS + 1));
    expect(out[0]).toMatchObject({ status: "error", uuid: "u", error: "No result after 10 minutes" });
    expect(out[1].error).toBe("No result after 10 minutes (HTTP 401)");
    expect(out[2]).toBe(done);
  });

  it("does not give up on a batch whose date cannot be read", () => {
    expect(giveUpOnStale([scan()], "", after(0))[0].status).toBe("running");
  });
});
