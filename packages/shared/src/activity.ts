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
  /**
   * UTC ISO 8601 time `recentKills` counts from: an hour ago, or later while the server is still
   * collecting killmails. null: no killmail data, so `recentKills` is unknown rather than zero.
   */
  readonly recentKillsSince?: string | null;
}

/**
 * Path of one system's recent killmails: `GET /api/activity/kills?systemId=<id>`.
 * Errors: ApiErrorResponse (api-error.ts); `badRequest` for a `systemId` that is not a solar
 * system id, `unavailable` when zKillboard cannot be read.
 */
export const ACTIVITY_SYSTEM_KILLS_PATH = "/api/activity/kills";

/** Query parameter of `ACTIVITY_SYSTEM_KILLS_PATH`. */
export const ACTIVITY_SYSTEM_ID_PARAM = "systemId";

/** The most killmails one answer holds. */
export const SYSTEM_KILLS_MAX = 15;

/** One killmail of a system. A name is null when there is none (NPC, structure) or it is unknown. */
export interface SystemKillDto {
  /** zKillboard shows it at `https://zkillboard.com/kill/<killmailId>/`. */
  readonly killmailId: number;
  /** UTC ISO 8601. */
  readonly occurredAt: string;
  readonly victimShipName: string | null;
  readonly victimName: string | null;
  readonly victimCorporationName: string | null;
  readonly victimAllianceName: string | null;
  readonly attackerCount: number;
  /** zKillboard's estimate of the loss, in ISK. */
  readonly totalValue: number;
}

/** Body of `GET /api/activity/kills`. */
export interface SystemKillsResponse {
  readonly systemId: number;
  /** Newest first, at most `SYSTEM_KILLS_MAX`. */
  readonly kills: readonly SystemKillDto[];
  /** UTC ISO 8601 time of this answer. */
  readonly observedAt: string;
}
