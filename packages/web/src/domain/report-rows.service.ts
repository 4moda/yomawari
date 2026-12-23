import {
  byAttackers,
  enemySighting,
  type KillRecord,
  type PilotInShip,
  type ReportShip,
  type ReportShipCount,
} from "./report.value";

/** A line of a sighting's list: one pilot, or a number of ships with nobody to name. */
export type ReportRow =
  | { readonly kind: "pilot"; readonly pilot: PilotInShip; readonly count: 1 }
  | { readonly kind: "ship"; readonly ship: ReportShip; readonly count: number };

/** Those of one side: seen in one place, or in one kill. */
interface Side {
  readonly count: number;
  readonly ships: readonly ReportShipCount[];
  readonly pilots: readonly PilotInShip[];
}

/** Those who did a kill, friends too. */
export interface Attackers extends Side {
  readonly friendlyCount: number;
  readonly ships: KillRecord["attackers"]["ships"];
}

/** The lines of a side: each known pilot, then the rest grouped by ship. */
export function reportRows({ ships, pilots }: Side): ReportRow[] {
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
 * How many people of a side the `rows` leave out. With intel, a ship line may be the ship of a
 * named pilot, so pilots and ships are not added.
 */
export function unlisted({ count }: Side, rows: readonly ReportRow[], intel: boolean): number {
  const sum = (kind: ReportRow["kind"]) =>
    rows.reduce((total, row) => total + (row.kind === kind ? row.count : 0), 0);
  const [pilots, ships] = [sum("pilot"), sum("ship")];
  return Math.max(0, count - (intel ? Math.max(pilots, ships) : pilots + ships));
}

/** How many of the enemies who did a kill have a row in a list of kills; the rest are summed up. */
const SHORT_ENEMIES = 3;

/**
 * The enemies among those who did a kill: how many, their ships, and the first `max` to list.
 * Null when there are none (only friends, or only NPCs).
 */
export function enemyAttackers(
  { count, friendlyCount, ships, pilots }: Attackers,
  max = SHORT_ENEMIES,
): Side | null {
  const enemies = enemySighting({ playerCount: count, friendlyCount, ships, pilots });
  return enemies && { ...enemies, pilots: enemies.pilots.slice(0, max) };
}

/** The pilots whom the rows of `kills` name: of friends who did it, only the number is told. */
export function namedInKills(kills: readonly KillRecord[]): ReadonlySet<number> {
  // Kills by the same attackers share the rows of the first one (`byAttackers`), whose pilots may
  // be listed in another order than the others'.
  const named = byAttackers(kills).flatMap((group) => {
    const attackers = group[0]?.attackers;
    return [
      ...group.map(({ victim }) => victim),
      ...((attackers && enemyAttackers(attackers)?.pilots) ?? []),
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
