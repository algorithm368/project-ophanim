import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ENDPOINTS } from "@/lib/ti/endpoints";

describe("ENDPOINTS", () => {
  it("points every kind at a route that exists", () => {
    for (const path of Object.values(ENDPOINTS)) {
      expect(existsSync(`app${path}/route.ts`), path).toBe(true);
    }
  });
});
