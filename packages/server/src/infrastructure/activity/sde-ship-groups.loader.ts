// Imported, not read at run time, so that the Lambda bundle carries it without another file.
import shipFile from "../../../../../data/ships.json";

/** Ship type id -> group id, from the SDE ship list (ADR 0004). */
export function shipGroupsOf(file: {
  readonly ships: readonly { readonly id: number; readonly groupId: number }[];
}): ReadonlyMap<number, number> {
  return new Map(file.ships.map(({ id, groupId }) => [id, groupId]));
}

/** From the committed list. */
export const SDE_SHIP_GROUPS = shipGroupsOf(shipFile);
