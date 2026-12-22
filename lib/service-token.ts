/**
 * The second way past the gate, for another server rather than a person.
 *
 * Themis, the incident console, checks a case's indicators here while it
 * builds a report prompt. It has no Google session to send, so it sends
 * `Authorization: Bearer <SERVICE_API_TOKEN>` instead. The token opens only
 * the three indicator checks: not the scanner, research, geo or the source
 * list, and never a page.
 *
 * Unset, or shorter than MIN_LENGTH, the token opens nothing, so a deploy that
 * never sets it behaves exactly as before.
 */
export const SERVICE_TOKEN_PATHS: readonly string[] = [
  "/api/check",
  "/api/check-domain",
  "/api/check-hash",
];

/** 32 characters: a random token from `openssl rand -hex 32` is 64. */
export const MIN_LENGTH = 32;

/**
 * Compares in time that does not depend on where the strings differ. Written
 * out rather than imported from node:crypto so the proxy can call it on any
 * runtime Next picks for it. Only the length can leak, and that is fixed by
 * how the token is generated, not secret.
 */
function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** True when the request carries the configured service token. */
export function hasServiceToken(
  headers: Headers,
  expected: string | undefined = process.env.SERVICE_API_TOKEN,
): boolean {
  if (!expected || expected.length < MIN_LENGTH) return false;
  const header = headers.get("authorization") ?? "";
  const match = /^Bearer (\S+)$/.exec(header);
  return match !== null && sameString(match[1], expected);
}

/** True when this path is one the token opens and the request carries it. */
export function isServiceRequest(pathname: string, headers: Headers): boolean {
  return SERVICE_TOKEN_PATHS.includes(pathname) && hasServiceToken(headers);
}
