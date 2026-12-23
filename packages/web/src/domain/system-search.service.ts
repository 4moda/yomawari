import type { SecurityBand } from "@yomawari/shared/domain/cartography/security-band.value";

export interface SystemMatch {
  readonly id: number;
  readonly name: string;
  readonly securityStatus: number;
  readonly securityBand: SecurityBand;
}

/** A shorter text would match too much of the map to be useful. */
const MIN_LENGTH = 2;
const MAX_MATCHES = 10;

/**
 * Finds systems by name, without regard to case: names that start with the text first, then names
 * that contain it, each group sorted by name. Null while the text is too short to search.
 */
export function searchSystems<T extends SystemMatch>(
  systems: readonly T[],
  text: string,
): readonly T[] | null {
  // System names have single spaces ("New Caldari"), so runs of spaces in the text are one.
  const query = text.trim().replace(/\s+/g, " ").toLowerCase();
  if (query.length < MIN_LENGTH) return null;
  return systems
    .map((system) => ({ system, lowerName: system.name.toLowerCase() }))
    .filter(({ lowerName }) => lowerName.includes(query))
    .sort(
      (a, b) =>
        Number(b.lowerName.startsWith(query)) - Number(a.lowerName.startsWith(query)) ||
        compare(a.lowerName, b.lowerName) ||
        compare(a.system.name, b.system.name) ||
        a.system.id - b.system.id,
    )
    .slice(0, MAX_MATCHES)
    .map(({ system }) => system);
}

/** Plain code-unit order, so the result does not depend on the browser's language. */
function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
