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

/**
 * Path of the recent kills on the map: `GET /api/activity/recent-kills`. The newest killmail of
 * each system with one in the last `RECENT_KILL_WINDOW_MS`, newest first.
 * Errors: ApiErrorResponse (api-error.ts); `unavailable` while the server has no killmail data,
 * which is not the same as an empty list (no kills).
 */
export const ACTIVITY_RECENT_KILLS_PATH = "/api/activity/recent-kills";

/** How long a kill counts as recent. */
export const RECENT_KILL_WINDOW_MS = 15 * 60 * 1000;

/** The most systems one answer holds: the ones with the newest kills. */
export const RECENT_KILLS_MAX = 200;

/** The most attackers listed for one kill; `attackerCount` counts them all. */
export const RECENT_KILL_ATTACKERS_MAX = 50;

/** A player among the attackers. */
export interface RecentKillAttackerDto {
  readonly characterId: number;
  readonly shipTypeId: number | null;
  /** The ship's class (an SDE group id); null without a ship or when it could not be looked up. */
  readonly shipGroupId: number | null;
}

/**
 * The newest killmail of one system. A name or id of the victim is null when there is none (NPC,
 * structure, no alliance); a name or ship group is also null when it could not be looked up.
 */
export interface RecentKillDto {
  /** zKillboard shows it at `https://zkillboard.com/kill/<killmailId>/`. */
  readonly killmailId: number;
  readonly systemId: number;
  /** UTC ISO 8601. */
  readonly occurredAt: string;
  /** The portrait is `https://images.evetech.net/characters/<id>/portrait`. */
  readonly victimCharacterId: number | null;
  readonly victimName: string | null;
  readonly victimCorporationName: string | null;
  /** The logo is `https://images.evetech.net/alliances/<id>/logo`. */
  readonly victimAllianceId: number | null;
  readonly victimAllianceName: string | null;
  readonly victimShipTypeId: number | null;
  /** The ship's class (an SDE group id). */
  readonly victimShipGroupId: number | null;
  readonly victimShipName: string | null;
  readonly attackerCount: number;
  /** The players among the attackers, at most `RECENT_KILL_ATTACKERS_MAX`. */
  readonly attackers: readonly RecentKillAttackerDto[];
}

/** Body of `GET /api/activity/recent-kills`. */
export interface RecentKillsResponse {
  readonly kills: readonly RecentKillDto[];
  /** UTC ISO 8601 time of this answer: ages are counted from it, not from the browser's clock. */
  readonly observedAt: string;
}
