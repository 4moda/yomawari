import {
  byAttackers,
  type KillRecord,
  type ReportPilot,
  type ReportShip,
  type Sighting,
} from "./report.value";

/** A line of a sighting's list: one pilot, or a number of ships with nobody to name. */
export type ReportRow =
  | { readonly kind: "pilot"; readonly pilot: ReportPilot; readonly count: 1 }
  | { readonly kind: "ship"; readonly ship: ReportShip; readonly count: number };

/** The lines of a sighting: each known pilot, then the rest grouped by ship. */
export function reportRows({ ships, pilots }: Sighting): ReportRow[] {
  const known = pilots.filter(({ characterId, name }) => characterId !== null || name !== null);
  const listed = new Map<number | string | null, number>();
  for (const pilot of known) listed.set(shipKey(pilot), (listed.get(shipKey(pilot)) ?? 0) + 1);
  return [
    ...known.map((pilot): ReportRow => ({ kind: "pilot", pilot, count: 1 })),
    ...ships
      .map((ship) => ({ ...ship, count: ship.count - (listed.get(shipKey(ship)) ?? 0) }))
      .filter(({ count }) => count > 0)
      .map((ship): ReportRow => ({ kind: "ship", ship, count: ship.count })),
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

/** How many of those who did it a short list names; the rest are summed up by ship. */
const SHORT_ATTACKERS = 2;

/** Those who did it that have a row of their own: all of them when they are all friends. */
export function listedAttackers({ count, friendlyCount, pilots }: KillRecord["attackers"]) {
  return count > 0 && friendlyCount >= count ? pilots : pilots.slice(0, SHORT_ATTACKERS);
}

/**
 * The pilots whom the rows of `kills` name. A line of friends is left out: closed, it names
 * nobody.
 */
export function namedInKills(kills: readonly KillRecord[]): ReadonlySet<number> {
  // Kills by the same attackers share the rows of the first one (`byAttackers`), whose pilots may
  // be listed in another order than the others'.
  const named = byAttackers(kills).flatMap((group) => {
    const attackers = group[0]?.attackers;
    return [
      ...group.map(({ victim }) => victim),
      ...(!attackers || attackers.friendlyCount >= attackers.count
        ? []
        : listedAttackers(attackers)),
    ];
  });
  return new Set(
    named.flatMap(({ characterId, name }) =>
      characterId === null || name === null ? [] : [characterId],
    ),
  );
}

export function shipKey({ shipTypeId, shipName }: ReportShip): number | string | null {
  return shipTypeId ?? shipName;
}
