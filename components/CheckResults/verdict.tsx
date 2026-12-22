import type { Verdict } from "@/lib/ti/types";

/** The verdict in words and in colour, for the rail picture and the reader who
 *  cannot see it. */
export const VERDICT_STYLE: Record<Verdict, { headline: string; text: string }> = {
    malicious: { headline: "Malicious", text: "text-red-600 dark:text-red-400" },
    suspicious: { headline: "Suspicious", text: "text-orange-600 dark:text-orange-400" },
    low: { headline: "Low risk", text: "text-amber-600 dark:text-amber-400" },
    clean: { headline: "Clean", text: "text-emerald-600 dark:text-emerald-400" },
    unknown: { headline: "Unknown", text: "text-muted-foreground" },
};
