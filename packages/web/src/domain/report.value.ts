import type { IntelNote } from "@yomawari/shared/domain/intel/intel-report.value";

/**
 * A report: who was seen lately in one system, as the map shows it (docs/domain/contexts.md). It
 * holds facts only, from killmails and from intel chat. Friends of the viewer are not in it: what
 * is here is the enemy. (The kills, friends' losses too, are listed apart: `KillRecord`.)
 */
export interface Report {
  readonly systemId: number;
  /** Enemies seen attacking there, by killmails; null for none. */
  readonly enemies: Sighting | null;
  /** Enemies who lost a ship there; null for none. */
  readonly losses: Sighting | null;
  /**
   * Enemies seen there, by intel chat. Kept apart from `enemies`: they may be the same ships, so
   * the two are never added up.
   */
  readonly intel?: IntelSighting | null;
}

/**
 * What intel chat last said about a system. `count` 0 means the number is not known. Its `ships`
 * are those written, which may be flown by the named pilots, so they need not add up to `count`.
 */
export interface IntelSighting extends Sighting {
  /** "nv": an enemy is there but cannot be seen. */
  readonly notVisible: boolean;
  /** Extra facts: a bubble, a camp, … */
  readonly notes?: readonly IntelNote[];
  /** The other end of the gate the enemy is at, when it was named. */
  readonly gateSystemId?: number;
  /** Stays the same while the newest line about the system does. */
  readonly id: string;
  /** A recent earlier fact, for display only. It says nothing about the current hull. */
  readonly previousHulls?: Readonly<Record<number, PreviousHullSighting>>;
  /** UTC of the named, hull-omitted sighting, for optional Feed-only historical context. */
  readonly hullOmittedAtUtc?: string;
}

export interface PreviousHullSighting {
  readonly shipName: string;
  readonly systemId: number;
  readonly at: number;
  readonly reportedAtUtc: string;
}

export interface Sighting {
  /** When the newest of them was seen, in ms on this computer's clock. */
  readonly at: number;
  /** How many there are, with or without a known pilot. */
  readonly count: number;
  /** All of them by ship, most first; the counts add up to `count`. */
  readonly ships: readonly ReportShipCount[];
  /** Those known one by one, the newest first; may be fewer than `count`, or none. */
  readonly pilots: readonly ReportPilot[];
}

/** Each part is null when it is not known. */
export interface ReportShip {
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
  readonly shipName: string | null;
}

export interface ReportShipCount extends ReportShip {
  readonly count: number;
}

/** One side of a kill report before removing the viewer's friends. */
export interface KillSide<TPilot extends { readonly friendly?: boolean }> {
  readonly playerCount: number;
  readonly friendlyCount: number;
  readonly ships: readonly (ReportShipCount & { readonly friendlyCount: number })[];
  readonly pilots: readonly TPilot[];
}

/** Remaining enemies after removing friends; null when nobody is left to report. */
export function enemySighting<TPilot extends { readonly friendly?: boolean }>(
  side: KillSide<TPilot>,
): {
  readonly count: number;
  readonly ships: ReportShipCount[];
  readonly pilots: TPilot[];
} | null {
  const count = side.playerCount - side.friendlyCount;
  // The server lists the others first, so they are all here unless there are more than it lists.
  const pilots = side.pilots.filter(({ friendly }) => !friendly);
  if (count <= 0 || pilots.length === 0) return null;
  const ships = side.ships
    .map(({ shipTypeId, shipGroupId, shipName, count: all, friendlyCount }) => ({
      shipTypeId,
      shipGroupId,
      shipName,
      count: all - friendlyCount,
    }))
    .filter((ship) => ship.count > 0);
  return { count, ships, pilots };
}

/**
 * One who was seen. Who it is may be unknown in part or in whole (a source may only say "3 of this
 * ship"); each part is also null when there is none (no alliance).
 */
export interface PilotInShip extends ReportShip {
  readonly characterId: number | null;
  readonly name: string | null;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  /** Their alliance's ticker, else the corporation's; only kills and intel carry it. */
  readonly ticker?: string | null;
  /** The viewer or their friend: only told of those who did a kill. */
  readonly friendly?: boolean;
}

/** One in a report, with when and by what they were seen. */
export interface ReportPilot extends PilotInShip {
  /** Where to read more about this sighting; null for nowhere. */
  readonly link: string | null;
  readonly seenAt: number;
}

/**
 * The viewer's standing towards a victim: "friendly" also for themselves, "bad" a negative one
 * down to -5, "terrible" below that.
 */
export type VictimStanding = "friendly" | "neutral" | "bad" | "terrible";

export interface PodLoss {
  readonly killmailId: number;
  /** ISO 8601, the server's. It is no earlier than the ship's, and so the time of the whole kill. */
  readonly occurredAt: string;
  readonly totalValue: number;
}

/**
 * One kill, as the feed and the hover card tell it: who did it, then the victim. A record of
 * what happened, so friends' losses are in it too and a later "clr" does not take it away.
 */
export interface KillRecord {
  readonly killmailId: number;
  readonly systemId: number;
  /** When it happened (with a pod: when that was lost), in ms on this computer's clock. */
  readonly at: number;
  /** The same loss in UTC milliseconds, before adjustment to this computer's clock. */
  readonly lossAtUtc?: number;
  readonly victim: ReportPilot & { readonly standing: VictimStanding };
  /** The victim's pod, lost soon after; null without one. */
  readonly pod: PodLoss | null;
  /** The players who did it, friends too but listed last; a `count` of 0 means NPCs only. */
  readonly attackers: Omit<Sighting, "ships"> & {
    readonly friendlyCount: number;
    readonly ships: readonly (ReportShipCount & { readonly friendlyCount: number })[];
  };
  /** Browser-local grouping identity from the uncapped known attackers, not for display. */
  readonly attackerIdentity?: string;
}

/** Groups the same known attackers and ship counts; legacy projections use the displayed pilots. */
export function attackersKey({
  attackerIdentity,
  attackers: { count, ships, pilots },
}: KillRecord): string {
  return JSON.stringify([
    count,
    ships.map((ship) => `${String(ship.shipTypeId ?? ship.shipName)}:${String(ship.count)}`).sort(),
    attackerIdentity ?? pilots.map(({ characterId, name }) => String(characterId ?? name)).sort(),
  ]);
}

/**
 * The kills, those by the very same attackers together (a fight's losses to one gang), each group
 * and each kill in it in the order given.
 */
export function byAttackers(kills: readonly KillRecord[]): KillRecord[][] {
  const groups = new Map<string, KillRecord[]>();
  for (const kill of kills) {
    const key = attackersKey(kill);
    const group = groups.get(key);
    if (group) group.push(kill);
    else groups.set(key, [kill]);
  }
  return [...groups.values()];
}

/** How new a sighting is: what the marker's movement and strength say. */
export type Freshness = "new" | "recent" | "older" | "stale";

export function freshness(at: number, now: number, lifetime: number): Freshness {
  const minutes = (now - at) / 60_000;
  // Shares of the lifetime (in minutes), in whole minutes: ages are drawn by the minute (`sameAges`).
  const until = (share: number) => Math.round(share * lifetime);
  if (minutes < until(0.2)) return "new";
  if (minutes < until(0.45)) return "recent";
  return minutes < until(0.8) ? "older" : "stale";
}

/** Whole minutes since `at`, 0 for one from the future (a clock that is off). */
export function ageMinutes(at: number, now: number): number {
  return Math.max(0, Math.floor((now - at) / 60_000));
}

const two = (value: number) => String(value).padStart(2, "0");

/** The time since `at` as m:ss, from an hour as h:mm:ss; 0:00 for one from the future. */
export function formatAge(at: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return h === 0 ? `${String(m)}:${two(s)}` : `${String(h)}:${two(m)}:${two(s)}`;
}

/** When the newest thing in the report was seen. */
export function newestAt({ enemies, losses, intel }: Report): number {
  return Math.max(enemies?.at ?? 0, losses?.at ?? 0, intel?.at ?? 0);
}

/**
 * The enemies a system's marker shows: the newer of what killmails and intel say (killmails when
 * both are as new); null for neither.
 */
export function newestEnemies({
  enemies,
  intel,
}: Report): { side: Sighting; intel: IntelSighting | null } | null {
  if (intel && (enemies === null || intel.at > enemies.at)) return { side: intel, intel };
  return enemies === null ? null : { side: enemies, intel: null };
}

/**
 * The reports still on the map at `now`: each side goes `lifetime` minutes after it was seen,
 * and a report with neither goes. The newest comes first.
 */
export function currentReports(
  reports: readonly Report[],
  now: number,
  lifetime: number,
): Report[] {
  const current = <T extends Sighting>(side: T | null) =>
    side !== null && now - side.at < lifetime * 60_000 ? side : null;
  return reports
    .map((report) => ({
      ...report,
      enemies: current(report.enemies),
      losses: current(report.losses),
      ...(report.intel && { intel: current(report.intel) }),
    }))
    .filter(({ enemies, losses, intel }) => enemies !== null || losses !== null || !!intel)
    .sort((a, b) => newestAt(b) - newestAt(a));
}

/**
 * `next`, with each item that says the same as before kept as the same object (and the same array
 * if nothing changed), so that what was drawn from it is not drawn again. JSON is enough to compare
 * them: they are plain data, built by the same code.
 */
function share<T>(previous: readonly T[], next: readonly T[], keyOf: (item: T) => number) {
  const before = new Map(previous.map((item) => [keyOf(item), item]));
  const shared = next.map((item) => {
    const old = before.get(keyOf(item));
    return old !== undefined && JSON.stringify(old) === JSON.stringify(item) ? old : item;
  });
  const same = shared.length === previous.length && shared.every((item, i) => item === previous[i]);
  return same ? previous : shared;
}

export const shareReports = (previous: readonly Report[], next: readonly Report[]) =>
  share(previous, next, ({ systemId }) => systemId);

export const shareKillRecords = (previous: readonly KillRecord[], next: readonly KillRecord[]) =>
  share(previous, next, ({ killmailId }) => killmailId);

/** Whether a report reads the same at both times: ages, and so freshness, go by whole minutes. */
export function sameAges(
  { enemies, losses, intel }: Report,
  before: number,
  after: number,
): boolean {
  return [enemies, losses, intel].every(
    (side) => !side || ageMinutes(side.at, before) === ageMinutes(side.at, after),
  );
}
