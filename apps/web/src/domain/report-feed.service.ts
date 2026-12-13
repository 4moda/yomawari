import { newestAt, type Report, type Sighting } from "./report.value";

/** The feed of reports (docs/domain/contexts.md): the map's reports as a filtered, sorted list. */
export type FeedSort = "newest" | "nearest";
/** Both sides of a report, only the enemies seen (attacks), or only their losses. */
export type FeedKind = "all" | "enemies" | "losses";

export interface FeedFilter {
  readonly sort: FeedSort;
  readonly kind: FeedKind;
  /** Only systems at most this many jumps away; null for any. */
  readonly maxJumps: number | null;
  /** Part of a system's or a pilot's name, in any case; empty for any. */
  readonly text: string;
}

/** Every report, newest first: where the feed starts. */
export const EVERY_REPORT: FeedFilter = { sort: "newest", kind: "all", maxJumps: null, text: "" };

export interface FeedEntry {
  /** The report, without the side that `kind` leaves out. */
  readonly report: Report;
  readonly systemName: string;
  /** Jumps from where the character is; null when that is not known, or there is no way. */
  readonly jumps: number | null;
}

/**
 * The reports the filter lets through, in its order. A report of a system without a name (not in
 * the universe file) is left out. `distances` is null while the character's place is unknown: then
 * `maxJumps` and the "nearest" sort have nothing to work with and are ignored.
 */
export function feedEntries(
  reports: readonly Report[],
  systemName: (systemId: number) => string | undefined,
  distances: ReadonlyMap<number, number> | null,
  { sort, kind, maxJumps, text }: FeedFilter,
): FeedEntry[] {
  const wanted = text.trim().toLowerCase();
  const matches = (name: string | null) => name !== null && name.toLowerCase().includes(wanted);
  const named = (side: Sighting | null) => side?.pilots.some(({ name }) => matches(name)) ?? false;
  const entries = reports.flatMap((whole): FeedEntry[] => {
    const report = {
      ...whole,
      enemies: kind === "losses" ? null : whole.enemies,
      losses: kind === "enemies" ? null : whole.losses,
    };
    const name = systemName(report.systemId);
    if (name === undefined || (report.enemies === null && report.losses === null)) return [];
    const jumps = distances?.get(report.systemId) ?? null;
    if (distances !== null && maxJumps !== null && (jumps === null || jumps > maxJumps)) return [];
    if (wanted !== "" && !matches(name) && !named(report.enemies) && !named(report.losses)) {
      return [];
    }
    return [{ report, systemName: name, jumps }];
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
 * before is something new: a pilot's link changes with each newer kill. (The times of sightings
 * cannot tell this, since they shift a little with each answer.)
 */
export function sightingKeys(reports: readonly Report[]): Map<string, number> {
  const keys = new Map<string, number>();
  for (const { systemId, enemies, losses } of reports) {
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
