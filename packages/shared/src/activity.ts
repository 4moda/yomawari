/**
 * Path of the system activity endpoint.
 * GET returns per-system 1-hour ESI jump/kill statistics merged with recent kill counts, sorted by
 * `systemId` ascending (only systems with at least one non-zero count).
 * Errors: ApiErrorResponse (api-error.ts).
 */
export const ACTIVITY_SYSTEMS_PATH = "/api/v1/system-activities";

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
 * The kills of the server's live feed, filled up with older ones from the saved copy of
 * zKillboard's system list (ADR 0018).
 * With a session, the viewer's standing towards each victim is told (`victimStanding`).
 * Errors: ApiErrorResponse (api-error.ts); `badRequest` for a `systemId` that is not a solar
 * system id, `notFound` for one that is not on the map, `unavailable` when there is no kill to show and zKillboard's list, needed for that,
 * cannot be read.
 */
export const ACTIVITY_SYSTEM_KILLS_PATH = "/api/activity/kills";

/** Query parameter of `ACTIVITY_SYSTEM_KILLS_PATH`. */
export const ACTIVITY_SYSTEM_ID_PARAM = "systemId";

/** The most killmails one answer holds. */
export const SYSTEM_KILLS_MAX = 15;

/**
 * The viewer's standing towards a victim: "friendly" (themselves, own corporation or alliance, or
 * a positive contact), "neutral" (also everyone when logged out), "bad" (a negative contact down
 * to -5) or "terrible" (below -5). The contacts themselves stay on the server.
 */
export type VictimStandingDto = "friendly" | "neutral" | "bad" | "terrible";

/**
 * The victim's capsule, lost in the same system soon after the ship of the kill it is part of
 * (docs/domain/contexts.md): it has no line of its own.
 */
export interface PodLossDto {
  readonly killmailId: number;
  /** UTC ISO 8601. */
  readonly occurredAt: string;
  readonly totalValue: number;
}

/** One killmail of a system. A name is null when there is none (NPC, structure) or it is unknown. */
export interface SystemKillDto {
  /** zKillboard shows it at `https://zkillboard.com/kill/<killmailId>/`. */
  readonly killmailId: number;
  /** UTC ISO 8601. */
  readonly occurredAt: string;
  /** An id is null where there is no one, as is its name. */
  readonly victimShipTypeId: number | null;
  readonly victimShipName: string | null;
  readonly victimCharacterId: number | null;
  readonly victimName: string | null;
  readonly victimCorporationId: number | null;
  readonly victimCorporationName: string | null;
  readonly victimAllianceId: number | null;
  readonly victimAllianceName: string | null;
  /** Their alliance's ticker, else the corporation's; null while not known. */
  readonly victimTicker: string | null;
  readonly victimStanding: VictimStandingDto;
  /** The ship of the final blow, else of the first attacker listed. */
  readonly attackerShipTypeId: number | null;
  readonly attackerShipName: string | null;
  /** Those of the pod's killmail too. */
  readonly attackerCount: number;
  /** zKillboard's estimate of the loss, in ISK. */
  readonly totalValue: number;
  readonly pod: PodLossDto | null;
}

/** Body of `GET /api/activity/kills`. */
export interface SystemKillsResponse {
  readonly systemId: number;
  /** Newest first, at most `SYSTEM_KILLS_MAX`. */
  readonly kills: readonly SystemKillDto[];
  /**
   * null: nothing is known to be missing. "recent": the live feed does not reach back to what the
   * system list covers, so the newest kills may be missing. "older": there is no list, saved or
   * read now, so only the live feed's kills are here.
   */
  readonly missing: "recent" | "older" | null;
  /** Whether the viewer's standings were read: false when logged out or the contacts failed. */
  readonly personalized: boolean;
  /** UTC ISO 8601 time of this answer. */
  readonly observedAt: string;
}

/**
 * Path of the recent kills on the map: `GET /api/activity/recent-kills`. One entry for each system
 * where a player was last seen attacking or losing a ship in the window, the newest kill first.
 * The window is the query's `RECENT_KILL_MINUTES_PARAM`: one of the report durations of the
 * settings (settings.ts, `REPORT_MINUTES_CHOICES`), `REPORT_MINUTES_DEFAULT` without it. With a session, the viewer's friends are counted apart.
 * Errors: ApiErrorResponse (api-error.ts); `unavailable` while the server has no killmail data,
 * which is not the same as an empty list (no kills); `badRequest` for another window.
 */
export const ACTIVITY_RECENT_KILLS_PATH = "/api/activity/recent-kills";

/** Query parameter of `ACTIVITY_RECENT_KILLS_PATH`: the window in minutes. */
export const RECENT_KILL_MINUTES_PARAM = "minutes";

/** The most systems one answer holds: the ones with the newest kills. */
export const RECENT_KILLS_MAX = 200;

/** The most pilots listed for one side of a system; the counts are over all of them. */
export const RECENT_KILL_PILOTS_MAX = 50;

/**
 * The most kills `RecentKillsResponse.records` holds of one system: its newest. Every system of
 * `kills` has its records.
 */
export const RECENT_KILL_RECORDS_PER_SYSTEM = 20;

/** The most attackers listed for one kill; the counts are over all of them. */
export const RECENT_KILL_ATTACKERS_MAX = 5;

/** Who took part in a kill. An id or name is null when there is none or it is not known. */
export interface KillParticipantDto {
  readonly characterId: number | null;
  readonly name: string | null;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
  readonly shipName: string | null;
}

/** One kill: who lost what, and the players who did it. */
/** A participant with the ticker of their alliance (else corporation); null while not known. */
export type KillCombatantDto = KillParticipantDto & { readonly ticker: string | null };

export interface KillRecordDto {
  /** zKillboard shows it at `https://zkillboard.com/kill/<killmailId>/`. */
  readonly killmailId: number;
  readonly systemId: number;
  /** UTC ISO 8601. */
  readonly occurredAt: string;
  readonly victim: KillCombatantDto & { readonly standing: VictimStandingDto };
  readonly pod: PodLossDto | null;
  /** Players only; NPCs are not counted. Those of the pod's killmail too. */
  readonly attackers: {
    /** 0 when only NPCs did it. */
    readonly playerCount: number;
    /** By ship, most first; the counts add up to `playerCount`. */
    readonly ships: readonly Omit<RecentShipDto, "friendlyCount">[];
    /** How many of `playerCount` are the viewer or their friends. */
    readonly friendlyCount: number;
    /** At most `RECENT_KILL_ATTACKERS_MAX`, those who are not friends first. */
    readonly pilots: readonly (KillCombatantDto & { readonly friendly: boolean })[];
  };
}

/** How many players were seen in one kind of ship. */
export interface RecentShipDto {
  /** The ship's class (an SDE group id); null without a ship or when it could not be looked up. */
  readonly shipGroupId: number | null;
  readonly shipTypeId: number | null;
  readonly shipName: string | null;
  /** All players in this ship, friends included. */
  readonly count: number;
  readonly friendlyCount: number;
}

/** One player of one side. A name is null when there is none or it could not be looked up. */
export interface RecentPilotDto {
  readonly characterId: number;
  readonly name: string | null;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
  readonly shipName: string | null;
  /** The kill of this latest appearance: `https://zkillboard.com/kill/<killmailId>/`. */
  readonly killmailId: number;
  /** When it happened, UTC ISO 8601. */
  readonly lastSeenAt: string;
  readonly friendly: boolean;
}

/** The players of one side in a system. NPCs are not counted. */
export interface RecentPlayersDto {
  /** All of them, friends included: the others number `playerCount - friendlyCount`. */
  readonly playerCount: number;
  /** The viewer's friends (own corporation or alliance, or positive contacts); 0 when logged out. */
  readonly friendlyCount: number;
  /** By ship, most first. */
  readonly ships: readonly RecentShipDto[];
  /**
   * At most `RECENT_KILL_PILOTS_MAX`: those who are not friends first, newest seen first, then the
   * friends, so that friends do not push the others out.
   */
  readonly pilots: readonly RecentPilotDto[];
}

/**
 * One system. A player counts in one system only, that of their latest appearance in the window,
 * under `attackers` if they attacked then and under `losses` if they lost a ship then.
 *
 * The kill and victim fields are the record of one kill: the newest with a player attacker (the
 * newest when none has one). A name or id of the victim is null when there is none (NPC,
 * structure, no alliance); a name or ship group is also null when it could not be looked up.
 */
export interface RecentKillDto {
  /** zKillboard shows it at `https://zkillboard.com/kill/<killmailId>/`. */
  readonly killmailId: number;
  readonly systemId: number;
  /** When the kill above happened, UTC ISO 8601. */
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
  /** How many kills of the window happened in this system. */
  readonly killCount: number;
  /** When the newest of them happened, UTC ISO 8601. */
  readonly newestKillAt: string;
  /** Players seen attacking in this system in the window. */
  readonly attackers: RecentPlayersDto;
  /** Players who lost a ship in this system, and have not been seen since. */
  readonly losses: RecentPlayersDto & {
    /** UTC ISO 8601 time of the newest of these losses; null without any. */
    readonly latestAt: string | null;
  };
}

/** Body of `GET /api/activity/recent-kills`. */
export interface RecentKillsResponse {
  readonly kills: readonly RecentKillDto[];
  /**
   * Each kill of the window with a player on either side, the newest first, at most
   * `RECENT_KILL_RECORDS_PER_SYSTEM` of a system, for every system of `kills` (and others while
   * there is room). Unlike `kills`, friends and those who have since moved on are in it.
   */
  readonly records: readonly KillRecordDto[];
  /** Older kills were left out of `records`. */
  readonly recordsTruncated: boolean;
  /**
   * UTC ISO 8601: the kills go back to here. Later than `observedAt` minus the window while
   * the server warms up: then a system without an entry may still have had kills.
   */
  readonly since: string;
  /** More than `RECENT_KILLS_MAX` systems had something: some are left out. */
  readonly truncated: boolean;
  /**
   * False when logged out (nobody counts as a friend) or the contacts could not be read (only the
   * own corporation and alliance do).
   */
  readonly personalized: boolean;
  /** UTC ISO 8601 time of this answer: ages are counted from it, not from the browser's clock. */
  readonly observedAt: string;
}
