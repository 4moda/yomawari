/** The game's overview bracket a ship is drawn with (docs/domain/contexts.md). */
export type ShipClass =
  | "rookie"
  | "shuttle"
  | "capsule"
  | "frigate"
  | "destroyer"
  | "cruiser"
  | "battlecruiser"
  | "battleship"
  | "carrier"
  | "supercarrier"
  | "dreadnought"
  | "forceauxiliary"
  | "titan"
  | "industrial"
  | "industrialcommand"
  | "freighter"
  | "miningfrigate"
  | "miningdestroyer"
  | "miningbarge"
  | "unknown";

// SDE ship groups, as the game client assigns brackets to them (assets/ship-brackets/README.md).
const GROUPS: Record<Exclude<ShipClass, "unknown" | "miningdestroyer">, readonly number[]> = {
  rookie: [237, 1022],
  shuttle: [31],
  capsule: [29],
  frigate: [25, 324, 830, 831, 834, 893, 1527],
  destroyer: [420, 541, 1305, 1534],
  cruiser: [26, 358, 832, 833, 894, 906, 963, 1972, 5087],
  battlecruiser: [419, 540, 1201, 4902],
  battleship: [27, 898, 900],
  carrier: [547, 5120],
  supercarrier: [659],
  dreadnought: [485, 4594],
  forceauxiliary: [1538],
  titan: [30],
  industrial: [28, 380, 1202],
  industrialcommand: [941],
  freighter: [513, 883, 902],
  miningfrigate: [1283],
  miningbarge: [463, 543],
};

// Ship types whose bracket is not their group's: the mining hulls among frigates and destroyers,
// and the Echelon.
const TYPES = new Map<number, ShipClass>([
  [3532, "rookie"],
  [32880, "miningfrigate"],
  [89648, "miningfrigate"],
  [89240, "miningdestroyer"],
  [89647, "miningdestroyer"],
  [89649, "miningdestroyer"],
  [91174, "miningdestroyer"],
]);

const CLASSES = new Map(
  Object.entries(GROUPS).flatMap(([shipClass, ids]) =>
    ids.map((id) => [id, shipClass as ShipClass] as const),
  ),
);

/** "unknown" when neither the type nor the group is known. */
export function shipClass(shipGroupId: number | null, shipTypeId: number | null): ShipClass {
  const ofType = shipTypeId === null ? undefined : TYPES.get(shipTypeId);
  const ofGroup = shipGroupId === null ? undefined : CLASSES.get(shipGroupId);
  return ofType ?? ofGroup ?? "unknown";
}

/** How many people flew each class, most first. */
export function countByClass(
  ships: readonly {
    readonly shipGroupId: number | null;
    readonly shipTypeId: number | null;
    readonly count: number;
  }[],
): { readonly shipClass: ShipClass; readonly count: number }[] {
  const counts = new Map<ShipClass, number>();
  for (const { shipGroupId, shipTypeId, count } of ships) {
    const of = shipClass(shipGroupId, shipTypeId);
    counts.set(of, (counts.get(of) ?? 0) + count);
  }
  return [...counts]
    .map(([shipClass, count]) => ({ shipClass, count }))
    .sort((a, b) => b.count - a.count);
}
