import type { SystemId } from "../../shared-kernel/system-id.value";
import type { Killmail } from "./killmail.entity";

// When a saved list of a system's killmails can answer alone (docs/domain/contexts.md, ADR 0018).

const MINUTE_MS = 60 * 1000;
/**
 * How far behind zKillboard's system list can be: it is served with `max-age=3600`, and our client
 * keeps it 5 minutes more.
 */
export const SYSTEM_LIST_MAX_LAG_MS = 65 * MINUTE_MS;
/** How far behind the live feed can be while it says it has current data. */
export const LIVE_FEED_MAX_LAG_MS = 10 * MINUTE_MS;
/** A list the live feed does not cover is asked for again after this. */
export const LIST_REFRESH_MS = 5 * MINUTE_MS;
/** A covered list too, after this: the live feed can skip a file it cannot read. */
export const COVERED_LIST_REFRESH_MS = 6 * 60 * MINUTE_MS;
/** A list not read from zKillboard for this long is as good as none. */
export const LIST_EXPIRY_MS = 7 * 24 * 60 * MINUTE_MS;

/** The newest killmails known of one system. */
export interface SystemKillList {
  readonly systemId: SystemId;
  /** Newest first. */
  readonly kills: readonly Killmail[];
  /** When zKillboard's list was last read. */
  readonly fetchedAt: Date;
  /**
   * No kill published before this time is missing, apart from those pushed out by newer ones.
   * What came after has to come from the live feed.
   */
  readonly completeUntil: Date;
}

/** A list just read from zKillboard, which is complete only up to its possible lag. */
export function fetchedKillList(
  systemId: SystemId,
  kills: readonly Killmail[],
  fetchedAt: Date,
): SystemKillList {
  const completeUntil = new Date(fetchedAt.getTime() - SYSTEM_LIST_MAX_LAG_MS);
  return { systemId, kills, fetchedAt, completeUntil };
}

/**
 * What both lists know: each kill once (`newer`'s where both have it), the newest `max`, and the
 * later of the two times.
 */
export function mergeKillLists(
  older: SystemKillList | null,
  newer: SystemKillList,
  max: number,
): SystemKillList {
  const byId = new Map([...(older?.kills ?? []), ...newer.kills].map((kill) => [kill.id, kill]));
  const later = (a: Date, b: Date | undefined) => (b !== undefined && b > a ? b : a);
  return {
    systemId: newer.systemId,
    kills: [...byId.values()]
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
      .slice(0, max),
    fetchedAt: later(newer.fetchedAt, older?.fetchedAt),
    completeUntil: later(newer.completeUntil, older?.completeUntil),
  };
}

/**
 * Whether the live feed, which reaches back to `liveSince` without a gap (null: no data), holds
 * everything the list can be missing.
 */
export function isCoveredByLiveFeed(list: SystemKillList, liveSince: Date | null): boolean {
  return liveSince !== null && liveSince < list.completeUntil;
}

/** The list with what the live feed's kills add, given whether the feed covers it. */
export function withLiveKills(
  list: SystemKillList,
  live: readonly Killmail[],
  covered: boolean,
  now: Date,
  max: number,
): SystemKillList {
  const completeUntil = covered
    ? new Date(now.getTime() - LIVE_FEED_MAX_LAG_MS)
    : list.completeUntil;
  return mergeKillLists(list, { ...list, kills: live, completeUntil }, max);
}

/** Whether zKillboard should be asked for the system again. */
export function isRefreshDue(list: SystemKillList, covered: boolean, now: Date): boolean {
  const after = covered ? COVERED_LIST_REFRESH_MS : LIST_REFRESH_MS;
  return now.getTime() - list.fetchedAt.getTime() >= after;
}

/** From then on the list counts as none, and a store may delete it (ADR 0009). */
export function killListExpiresAt(list: SystemKillList): Date {
  return new Date(list.fetchedAt.getTime() + LIST_EXPIRY_MS);
}
