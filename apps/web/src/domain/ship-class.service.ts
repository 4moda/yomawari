/**
 * The rough size of a ship, from its SDE group id (docs/domain/contexts.md). The map, and later the
 * cards, draw one placeholder shape per class until official class icons replace them.
 */
export type ShipClass = "small" | "medium" | "large" | "other";

/** Frigates (all kinds), destroyers and corvettes. */
const SMALL = [25, 237, 324, 420, 541, 830, 831, 834, 893, 1283, 1305, 1527, 1534];
/** Cruisers (all kinds) and battlecruisers. */
const MEDIUM = [26, 358, 419, 540, 832, 833, 894, 906, 963, 1201, 1972];
/** Battleships and capital combat ships. */
const LARGE = [27, 30, 485, 547, 659, 898, 900, 1538, 4594];

const CLASSES = new Map<number, ShipClass>([
  ...SMALL.map((id) => [id, "small"] as const),
  ...MEDIUM.map((id) => [id, "medium"] as const),
  ...LARGE.map((id) => [id, "large"] as const),
]);

/** "other" for industrials, pods, shuttles and unknown ships. */
export function shipClass(shipGroupId: number | null): ShipClass {
  return (shipGroupId === null ? undefined : CLASSES.get(shipGroupId)) ?? "other";
}

/** Interdictors and Heavy Interdiction Cruisers: they stop a ship from warping away. */
export function isInterdictor(shipGroupId: number | null): boolean {
  return shipGroupId === 541 || shipGroupId === 894;
}
