import { algoFromLength, parseHash } from "@/lib/hash";
import { checkHash } from "@/lib/ti/hash/check";
import { hashSources } from "@/lib/ti/hash/registry";
import {
  getCachedHashResult,
  setCachedHashResult,
} from "@/lib/ti/cache";
import { makeIndicatorRoute, type Validated } from "@/lib/ti/route-handler";
import { hashFacts } from "@/lib/ti/facts";
import { requireSession } from "@/lib/require-session";
import type { HashCheckResult } from "@/lib/ti/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// See app/api/check/route.ts: same reasoning, same 15s longest source timeout
// (several sources in lib/ti/hash/registry.ts share it).
export const maxDuration = 30;

/** Validate the hash up front, returning the clean hash or an error Response. */
function validateHash(raw: string | null): Validated<string> {
  if (!raw) {
    return {
      error: Response.json(
        { error: "Missing 'hash' parameter" },
        { status: 400 },
      ),
    };
  }
  const parsed = parseHash(raw);
  if (!parsed) {
    return {
      error: Response.json(
        { error: "Invalid file hash. Provide an MD5, SHA-1, or SHA-256 digest." },
        { status: 400 },
      ),
    };
  }
  return { value: parsed.hash };
}

const route = makeIndicatorRoute<string, HashCheckResult>({
  paramName: "hash",
  label: "hash",
  sources: hashSources,
  validate: validateHash,
  getCached: getCachedHashResult,
  setCached: setCachedHashResult,
  // validateHash only passes digests of a known length.
  run: (hash, onSettled) => checkHash(hash, algoFromLength(hash)!, onSettled),
  describe: hashFacts,
});

// The second lock. proxy.ts already refuses anonymous callers; this is what
// still refuses if the proxy's matcher is ever edited out from under us.
export async function GET(...args: Parameters<typeof route.GET>) {
  return (await requireSession(args[0])) ?? route.GET(...args);
}

export async function POST(...args: Parameters<typeof route.POST>) {
  return (await requireSession(args[0])) ?? route.POST(...args);
}
