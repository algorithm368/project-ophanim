import type { LookupType } from "@/lib/ioc";

/** Where each kind of indicator is checked. */
export const ENDPOINTS: Record<LookupType, string> = {
  ip: "/api/check",
  domain: "/api/check-domain",
  hash: "/api/check-hash",
};
