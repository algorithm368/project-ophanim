import { parseDomain } from "@/lib/domain";
import { checkDomain } from "@/lib/ti/domain/check";
import { domainSources } from "@/lib/ti/domain/registry";
import {
  getCachedDomainResult,
  setCachedDomainResult,
} from "@/lib/ti/cache";
import { makeIndicatorRoute, type Validated } from "@/lib/ti/route-handler";
import { domainFacts } from "@/lib/ti/facts";
import { requireSession } from "@/lib/require-session";
import type { DomainCheckResult } from "@/lib/ti/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// See app/api/check/route.ts: same reasoning. The longest source timeout here is
// Globalping's 25s (lib/ti/domain/sources/globalping.ts).
export const maxDuration = 30;

/** Validate the domain up front, returning the clean name or an error Response. */
function validateDomain(raw: string | null): Validated<string> {
  if (!raw) {
    return {
      error: Response.json(
        { error: "Missing 'domain' parameter" },
        { status: 400 },
      ),
    };
  }
  const parsed = parseDomain(raw);
  if (!parsed) {
    return {
      error: Response.json({ error: "Invalid domain name" }, { status: 400 }),
    };
  }
  if (parsed.isReserved) {
    return {
      error: Response.json(
        {
          error: `Cannot check special-use domain: ${parsed.scopeNote}`,
          scope: parsed.scopeNote,
        },
        { status: 422 },
      ),
    };
  }
  return { value: parsed.domain };
}

const route = makeIndicatorRoute<string, DomainCheckResult>({
  paramName: "domain",
  label: "domain",
  sources: domainSources,
  validate: validateDomain,
  getCached: (domain) => getCachedDomainResult(domain),
  setCached: (domain, result) => setCachedDomainResult(domain, result),
  run: (domain, onSettled) => checkDomain(domain, onSettled),
  describe: domainFacts,
});

// The second lock. proxy.ts already refuses anonymous callers; this is what
// still refuses if the proxy's matcher is ever edited out from under us.
export async function GET(...args: Parameters<typeof route.GET>) {
  return (await requireSession(args[0])) ?? route.GET(...args);
}

export async function POST(...args: Parameters<typeof route.POST>) {
  return (await requireSession(args[0])) ?? route.POST(...args);
}
