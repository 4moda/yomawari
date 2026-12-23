// Imported, not read at run time, so that the Lambda bundle carries it without another file.
import shipFile from "../../../../../data/ships.json";

/** Ship type id -> group id, from the committed SDE ship list (ADR 0004). */
export const SDE_SHIP_GROUPS: ReadonlyMap<number, number> = new Map(
  shipFile.ships.map(({ id, groupId }) => [id, groupId]),
);
