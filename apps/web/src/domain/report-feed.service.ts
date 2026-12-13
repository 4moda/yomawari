import { newestAt, type Report } from "./report.value";

/** The feed of reports (docs/domain/contexts.md): the map's reports as a filtered, sorted list. */
export type FeedSort = "newest" | "nearest";
/** All of a report, only the enemies seen attacking, only their losses, or only intel. */
export type FeedKind = "all" | "enemies" | "losses" | "intel";

export interface FeedFilter {
  readonly sort: FeedSort;
  readonly kind: FeedKind;
  /** Only systems at most this many jumps away; null for any. */
  readonly maxJumps: number | null;
}

/** Every report, newest first: where the feed starts. */
export const EVERY_REPORT: FeedFilter = { sort: "newest", kind: "all", maxJumps: null };

export interface FeedEntry {
  /** The report, without the side that `kind` leaves out. */
  readonly report: Report;
  /** Jumps from where the character is; null when that is not known, or there is no way. */
  readonly jumps: number | null;
}

/**
 * The reports the filter lets through, in its order. A report of a system that is not known (not in the
 * universe file) is left out. `distances` is null while the character's place is unknown: then
 * `maxJumps` and the "nearest" sort have nothing to work with and are ignored.
 */
export function feedEntries(
  reports: readonly Report[],
  isKnown: (systemId: number) => boolean,
  distances: ReadonlyMap<number, number> | null,
  { sort, kind, maxJumps }: FeedFilter,
): FeedEntry[] {
  const entries = reports.flatMap((whole): FeedEntry[] => {
    const report = {
      ...whole,
      enemies: kind === "all" || kind === "enemies" ? whole.enemies : null,
      losses: kind === "all" || kind === "losses" ? whole.losses : null,
      intel: kind === "all" || kind === "intel" ? (whole.intel ?? null) : null,
    };
    const empty = report.enemies === null && report.losses === null && report.intel === null;
    if (!isKnown(report.systemId) || empty) return [];
    const jumps = distances?.get(report.systemId) ?? null;
    if (distances !== null && maxJumps !== null && (jumps === null || jumps > maxJumps)) return [];
    return [{ report, jumps }];
  });
  const newest = (a: FeedEntry, b: FeedEntry) => newestAt(b.report) - newestAt(a.report);
  // A system with no way to it is farther than any with one.
  const far = ({ jumps }: FeedEntry) => jumps ?? Number.MAX_SAFE_INTEGER;
  return entries.sort(
    sort === "nearest" && distances !== null ? (a, b) => far(a) - far(b) || newest(a, b) : newest,
  );
}

/**
 * One key for each pilot seen in each report, with the system it is in. A key that was not there
 * before is something new: a pilot's link changes with each newer kill, and intel's id with each
 * newer line. (The times of sightings cannot tell this, since they shift a little with each answer.)
 */
export function sightingKeys(reports: readonly Report[]): Map<string, number> {
  const keys = new Map<string, number>();
  for (const { systemId, enemies, losses, intel } of reports) {
    if (intel) keys.set(`${String(systemId)} intel ${intel.id}`, systemId);
    for (const [side, sighting] of [
      ["enemies", enemies],
      ["losses", losses],
    ] as const) {
      for (const pilot of sighting?.pilots ?? []) {
        const who = pilot.link ?? String(pilot.characterId ?? pilot.name);
        keys.set(`${String(systemId)} ${side} ${who}`, systemId);
      }
    }
  }
  return keys;
}
