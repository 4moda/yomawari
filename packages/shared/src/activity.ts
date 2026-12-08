/**
 * Path of the system activity endpoint.
 * GET returns per-system 1-hour ESI jump/kill statistics merged with recent kill counts, sorted by
 * `systemId` ascending (only systems with at least one non-zero count).
 * Errors: ApiErrorResponse (api-error.ts).
 */
export const ACTIVITY_SYSTEMS_PATH = "/api/activity/systems";

/** Aggregated activity statistics for a single solar system. */
export interface SystemActivityDto {
  readonly systemId: number;
  readonly shipJumps: number;
  readonly shipKills: number;
  readonly podKills: number;
  readonly npcKills: number;
  readonly recentKills: number;
}

/** Body of `GET /api/activity/systems`. */
export interface SystemActivityResponse {
  readonly systems: readonly SystemActivityDto[];
  /** UTC ISO 8601 timestamp when the activity snapshot was observed. */
  readonly observedAt: string;
}
