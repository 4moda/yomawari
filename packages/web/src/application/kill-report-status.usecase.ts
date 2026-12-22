import type { KillReportUpdate } from "./activity-api.port";

export interface KillReportStatus {
  /** Block deadline adjusted to this computer's clock while still in effect; null otherwise. */
  readonly blockedUntil: number | null;
  /** Whether the feed cannot be trusted as current (blocked, disconnected, unavailable, logged out). */
  readonly failed: boolean;
  /** Whether the feed itself is live and complete enough for same-system hull estimation. */
  readonly canEstimateIntelHull: boolean;
}

export interface KillReportCoverage {
  readonly historyFrom: number | null;
  readonly truncated: boolean;
  readonly recordsTruncated: boolean;
}

/** Computes the active block deadline adjusted to this computer's clock; null if not blocked. */
export function activeBlockedUntil(
  update: Pick<KillReportUpdate, "blockedUntil" | "offset">,
  now: number,
): number | null {
  if (update.blockedUntil === null) return null;
  const blocked = Date.parse(update.blockedUntil) + update.offset;
  return blocked > now ? blocked : null;
}

/**
 * Evaluates live feed health and hull-estimation eligibility independently of display-window
 * coverage (truncation or warm-up of the map/record projection does not block estimation).
 */
export function evaluateKillReportStatus(
  update: Pick<KillReportUpdate, "status" | "incomplete" | "blockedUntil" | "offset">,
  now: number,
): KillReportStatus {
  const blockedUntil = activeBlockedUntil(update, now);
  const failed =
    blockedUntil !== null ||
    update.status === "disconnected" ||
    update.status === "unavailable" ||
    update.status === "unauthenticated";
  const canEstimateIntelHull = update.status === "live" && !failed && !update.incomplete;
  return { blockedUntil, failed, canEstimateIntelHull };
}

/**
 * Evaluates whether a system missing from the projected report truly had none: requires a live,
 * unblocked, complete feed covering the full display window with no truncated systems or records.
 */
export function isKillReportComplete(
  status: KillReportStatus,
  coverage: KillReportCoverage,
): boolean {
  return (
    status.canEstimateIntelHull &&
    coverage.historyFrom === null &&
    !coverage.truncated &&
    !coverage.recordsTruncated
  );
}
