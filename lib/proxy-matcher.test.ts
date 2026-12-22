import { expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: () => undefined }));

import { config } from "@/proxy";

const guarded = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

// An indicator is a path segment, so a rule about file extensions once let
// these through with no session.
it.each([
  "/",
  "/scan/https%3A%2F%2Fevil.com%2Finvoice.png",
  "/scan/https%3A%2F%2Fevil.com%2Fa.txt",
  "/check/x.png",
  "/check/favicon.ico",
  "/api/check",
])("guards %s", (path) => expect(guarded(path)).toBe(true));

it.each(["/sign-in", "/auth-error", "/api/auth/callback/google", "/favicon.ico", "/_next/static/a.js"])(
  "leaves %s open",
  (path) => expect(guarded(path)).toBe(false),
);
