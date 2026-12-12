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
  /** How many pilots, all of them. */
  readonly count: number;
  /** How many of them in each ship group (null: unknown ship). */
  readonly ships: readonly { readonly shipGroupId: number | null; readonly count: number }[];
  /** The newest first; may be fewer than `count`. */
  readonly pilots: readonly ReportPilot[];
}

/** Each part is null when there is none (no alliance) or it is not known. */
export interface ReportPilot {
  readonly characterId: number;
  readonly name: string | null;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  readonly shipTypeId: number | null;
  readonly shipGroupId: number | null;
  readonly shipName: string | null;
  readonly seenAt: number;
}

/** How long a sighting stays on the map. */
export const REPORT_LIFETIME_MS = 15 * 60 * 1000;

/** How new a sighting is: what the marker's movement and strength say. */
export type Freshness = "new" | "recent" | "older" | "stale";

export function freshness(at: number, now: number): Freshness {
  const minutes = (now - at) / 60_000;
  if (minutes < 3) return "new";
  if (minutes < 7) return "recent";
  return minutes < 12 ? "older" : "stale";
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
 * The reports still on the map at `now`: each side goes `REPORT_LIFETIME_MS` after it was seen,
 * and a report with neither goes. The newest comes first.
 */
export function currentReports(reports: readonly Report[], now: number): Report[] {
  const current = (side: Sighting | null) =>
    side !== null && now - side.at < REPORT_LIFETIME_MS ? side : null;
  return reports
    .map((report) => ({
      ...report,
      enemies: current(report.enemies),
      losses: current(report.losses),
    }))
    .filter(({ enemies, losses }) => enemies !== null || losses !== null)
    .sort((a, b) => newestAt(b) - newestAt(a));
}
