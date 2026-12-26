import type { IntelSighting, KillRecord, Report, Sighting } from "./report.value";

/**
 * The feed (docs/domain/contexts.md): for each system, its kills and what intel said, as a
 * filtered, sorted list.
 */
export type FeedSort = "newest" | "nearest";
/** Both sources, only the killmails, or only intel. */
export type FeedKind = "all" | "killmail" | "intel";

export interface FeedFilter {
  readonly sort: FeedSort;
  readonly kind: FeedKind;
  /** Only systems at most this many jumps away; null for any. */
  readonly maxJumps: number | null;
  /** Whose jumps count; null for whoever is nearest. */
  readonly characterId: number | null;
}

/** Where the feed starts until the user chooses otherwise. */
/** The choices of the jumps filter, besides any distance (null). */
export const FEED_MAX_JUMPS = [1, 3, 5, 10, 15, 20];

export const DEFAULT_FEED_FILTER: FeedFilter = {
  sort: "nearest",
  kind: "all",
  maxJumps: 10,
  characterId: null,
};

export interface FeedEntry {
  readonly systemId: number;
  /** The newest first. */
  readonly kills: readonly KillRecord[];
  readonly intel: IntelSighting | null;
  /** The enemies last seen there by killmails, each once. */
  readonly enemies: Sighting | null;
  /** When the newest thing in the entry was seen. */
  readonly at: number;
  /** Jumps from where the character is; null when that is not known, or there is no way. */
  readonly jumps: number | null;
}

/**
 * The entries the filter lets through, in its order. A system that is not known (not in the
 * universe file) is left out. `distances` is null while the character's place is unknown: then
 * `maxJumps` and the "nearest" sort have nothing to work with and are ignored (newest first).
 */
export function feedEntries(
  reports: readonly Report[],
  records: readonly KillRecord[],
  isKnown: (systemId: number) => boolean,
  distances: ReadonlyMap<number, number> | null,
  { sort, kind, maxJumps }: FeedFilter,
): FeedEntry[] {
  const systems = new Map<number, { kills: KillRecord[]; intel: IntelSighting | null }>();
  const of = (systemId: number) => {
    const found = systems.get(systemId) ?? { kills: [], intel: null };
    systems.set(systemId, found);
    return found;
  };
  if (kind !== "intel") {
    for (const record of [...records].sort((a, b) => b.at - a.at)) {
      of(record.systemId).kills.push(record);
    }
  }
  if (kind !== "killmail") {
    for (const { systemId, intel } of reports) if (intel) of(systemId).intel = intel;
  }

  const enemies = new Map(reports.map((report) => [report.systemId, report.enemies]));
  const entries = [...systems].flatMap(([systemId, { kills, intel }]): FeedEntry[] => {
    if (!isKnown(systemId)) return [];
    const jumps = distances?.get(systemId) ?? null;
    if (distances !== null && maxJumps !== null && (jumps === null || jumps > maxJumps)) return [];
    const at = Math.max(kills[0]?.at ?? 0, intel?.at ?? 0);
    return [{ systemId, kills, intel, enemies: enemies.get(systemId) ?? null, at, jumps }];
  });
  const newest = (a: FeedEntry, b: FeedEntry) => b.at - a.at;
  // A system with no way to it is farther than any with one.
  const far = ({ jumps }: FeedEntry) => jumps ?? Number.MAX_SAFE_INTEGER;
  return entries.sort(
    sort === "nearest" && distances !== null ? (a, b) => far(a) - far(b) || newest(a, b) : newest,
  );
}

/**
 * One key for each kill and each intel sighting, with the system it is in. A key that was not there
 * before is something new: each kill has its own id, and intel's id changes with each newer line.
 */
export function sightingKeys(
  reports: readonly Report[],
  records: readonly KillRecord[],
): Map<string, number> {
  const keys = new Map<string, number>();
  for (const { killmailId, systemId, pod } of records) {
    keys.set(`kill ${String(killmailId)}`, systemId);
    // A pod lost since the answer before is news too, though it has no line of its own.
    if (pod) keys.set(`kill ${String(pod.killmailId)}`, systemId);
  }
  for (const { systemId, intel } of reports) {
    if (intel) keys.set(`intel ${String(systemId)} ${intel.id}`, systemId);
  }
  return keys;
}
