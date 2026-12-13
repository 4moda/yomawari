/**
 * A report: who was seen lately in one system, as the map shows it (docs/domain/contexts.md). It
 * holds facts only, and says nothing about kills as such, so that intel from the game chat can feed
 * the same markers later. Friends of the viewer are not in it: what is here is the enemy.
 */
export interface Report {
  readonly systemId: number;
  /** Where it comes from, for the credit beside it. */
  readonly source: "zkillboard";
  /** Enemies seen there (as killers, for zKillboard); null for none. */
  readonly enemies: Sighting | null;
  /** Enemies who lost a ship there; null for none. */
  readonly losses: Sighting | null;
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

/**
 * One who was seen. Who it is may be unknown in part or in whole (a source may only say "3 of this
 * ship"); each part is also null when there is none (no alliance).
 */
export interface ReportPilot extends ReportShip {
  readonly characterId: number | null;
  readonly name: string | null;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  /** Where to read more about this sighting; null for nowhere. */
  readonly link: string | null;
  readonly seenAt: number;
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

/** When the newest thing in the report was seen. */
export function newestAt({ enemies, losses }: Report): number {
  return Math.max(enemies?.at ?? 0, losses?.at ?? 0);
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
  const current = (side: Sighting | null) =>
    side !== null && now - side.at < lifetime * 60_000 ? side : null;
  return reports
    .map((report) => ({
      ...report,
      enemies: current(report.enemies),
      losses: current(report.losses),
    }))
    .filter(({ enemies, losses }) => enemies !== null || losses !== null)
    .sort((a, b) => newestAt(b) - newestAt(a));
}

/**
 * `next`, with each report that says the same as before kept as the same object (and the same array
 * if nothing changed), so that what was drawn from it is not drawn again. JSON is enough to compare
 * them: they are plain data, built by the same code.
 */
export function shareReports(previous: readonly Report[], next: readonly Report[]) {
  const before = new Map(previous.map((report) => [report.systemId, report]));
  const shared = next.map((report) => {
    const old = before.get(report.systemId);
    return old !== undefined && JSON.stringify(old) === JSON.stringify(report) ? old : report;
  });
  const same = shared.length === previous.length && shared.every((r, i) => r === previous[i]);
  return same ? previous : shared;
}

/** Whether a report reads the same at both times: ages, and so freshness, go by whole minutes. */
export function sameAges({ enemies, losses }: Report, before: number, after: number): boolean {
  return [enemies, losses].every(
    (side) => side === null || ageMinutes(side.at, before) === ageMinutes(side.at, after),
  );
}
