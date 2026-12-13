import type { ReportPilot, ReportShip, ReportShipCount, Sighting } from "./report.value";

/** More than this many is a fleet: the hover card then sums up by ship. */
export const FLEET_FROM = 11;

/** A line of a sighting's list: one pilot, or a number of ships with nobody to name. */
export type ReportRow =
  | { readonly kind: "pilot"; readonly pilot: ReportPilot; readonly count: 1 }
  | { readonly kind: "ship"; readonly ship: ReportShip; readonly count: number };

/**
 * The lines of a sighting: each known pilot, then the rest grouped by ship. With `byShip`, every
 * one is summed up by ship instead, pilots or not.
 */
export function reportRows({ ships, pilots }: Sighting, byShip: boolean): ReportRow[] {
  const asRow = (ship: ReportShipCount): ReportRow => ({ kind: "ship", ship, count: ship.count });
  if (byShip) return ships.map(asRow);
  const known = pilots.filter(({ characterId, name }) => characterId !== null || name !== null);
  const listed = new Map<number | string | null, number>();
  for (const pilot of known) listed.set(shipKey(pilot), (listed.get(shipKey(pilot)) ?? 0) + 1);
  return [
    ...known.map((pilot): ReportRow => ({ kind: "pilot", pilot, count: 1 })),
    ...ships
      .map((ship) => ({ ...ship, count: ship.count - (listed.get(shipKey(ship)) ?? 0) }))
      .filter(({ count }) => count > 0)
      .map(asRow),
  ];
}

/**
 * How many people of a sighting the `rows` leave out. With intel, a ship line may be the ship of a
 * named pilot, so pilots and ships are not added.
 */
export function unlisted({ count }: Sighting, rows: readonly ReportRow[], intel: boolean): number {
  const sum = (kind: ReportRow["kind"]) =>
    rows.reduce((total, row) => total + (row.kind === kind ? row.count : 0), 0);
  const [pilots, ships] = [sum("pilot"), sum("ship")];
  return Math.max(0, count - (intel ? Math.max(pilots, ships) : pilots + ships));
}

/**
 * How many of `total` lines each of two lists gets: half each, and what one does not need goes to
 * the other.
 */
export function shareRows(first: number, second: number, total: number): [number, number] {
  const firstShare = Math.min(first, Math.max(Math.ceil(total / 2), total - second));
  return [firstShare, Math.min(second, total - firstShare)];
}

export function shipKey({ shipTypeId, shipName }: ReportShip): number | string | null {
  return shipTypeId ?? shipName;
}
