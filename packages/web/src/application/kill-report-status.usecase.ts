import type { KillReportUpdate } from "./activity-api.port";

/**
 * Kill reports are out of date when the feed was last known to work this long ago. With no new
 * kills the server only confirms that every 5 to 10 minutes (contexts.md, "Feed").
 */
export const KILL_REPORTS_STALE_MS = 15 * 60_000;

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

/** The UTC time the reports are from while they are out of date; null while they are not. */
export function staleSince(
  { checkedAt, offset }: Pick<KillReportUpdate, "checkedAt" | "offset">,
  now: number,
): number | null {
  return checkedAt !== null && now - offset - checkedAt >= KILL_REPORTS_STALE_MS ? checkedAt : null;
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
