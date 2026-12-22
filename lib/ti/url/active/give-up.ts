import type { ActiveScan } from "./types";

/** A scan normally settles in about 30 seconds, so ten minutes is long past
 *  any queue worth waiting on. */
export const GIVE_UP_AFTER_MS = 10 * 60_000;

/**
 * The scans as the page should see them: one still running this long after it
 * was submitted is reported as failed, which stops the polling and gives the
 * Rescan button back.
 *
 * Only the answer to a poll goes through here, never what is stored. The stored
 * scan stays `running` with its uuid, so a late result, or one poll that failed
 * on a network error, is still picked up by the next visit.
 */
export function giveUpOnStale(
  scans: ActiveScan[],
  submittedAt: string,
  now: number,
): ActiveScan[] {
  if (!(now - Date.parse(submittedAt) > GIVE_UP_AFTER_MS)) return scans;
  return scans.map((scan) =>
    scan.status === "running"
      ? {
          ...scan,
          status: "error",
          error: `No result after 10 minutes${scan.error ? ` (${scan.error})` : ""}`,
        }
      : scan,
  );
}
