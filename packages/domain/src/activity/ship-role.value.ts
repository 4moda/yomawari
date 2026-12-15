/** All tactical roles a ship can be classified into (value ShipRole in docs/domain/contexts.md). */
export const SHIP_ROLES = [
  "explorer",
  "miner",
  "industrial",
  "combat",
  "interdictor",
  "heavyInterdictor",
  "blackOps",
  "cyno",
  "capital",
  "unknown",
] as const;

export type ShipRole = (typeof SHIP_ROLES)[number];

/** True when `value` is one of the known `ShipRole` literals. */
export function isShipRole(value: string): value is ShipRole {
  return (SHIP_ROLES as readonly string[]).includes(value);
}
