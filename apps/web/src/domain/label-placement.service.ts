/** A box on the screen: its top-left corner, width and height (y points down). */
export interface LabelBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A system's name on the map: where its box is, and what decides its turn. */
export interface LabelCandidate {
  id: number;
  name: string;
  /** Jumps from the centre of the map; the centre is 0. */
  distance: number;
  box: LabelBox;
}

/**
 * Chooses the names to show so that no two overlap. Greedy: the names take turns, fewer jumps
 * from the centre first, then by name, then by id, and each is shown when its box does not
 * overlap a box already shown. So the centre (0 jumps) always shows. Returns the ids to show.
 */
export function placeLabels(candidates: readonly LabelCandidate[]): Set<number> {
  const turns = [...candidates].sort(
    (a, b) => a.distance - b.distance || compareText(a.name, b.name) || a.id - b.id,
  );
  const placed: LabelBox[] = [];
  const shown = new Set<number>();
  for (const { id, box } of turns) {
    if (placed.some((other) => overlaps(box, other))) continue;
    placed.push(box);
    shown.add(id);
  }
  return shown;
}

/** Boxes that only touch do not overlap. */
function overlaps(a: LabelBox, b: LabelBox): boolean {
  return (
    a.left < b.left + b.width &&
    b.left < a.left + a.width &&
    a.top < b.top + b.height &&
    b.top < a.top + a.height
  );
}

/** Character-code order, the same in every locale. */
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
