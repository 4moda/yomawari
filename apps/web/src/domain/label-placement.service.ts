/** A box on the screen: its top-left corner, width and height (y points down). */
export interface LabelBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A system's name on the map: where its text and its marker are, and what decides its turn. */
export interface LabelCandidate {
  id: number;
  name: string;
  /** Jumps from the centre of the map; the centre is 0. */
  distance: number;
  /** The text of the name only. */
  box: LabelBox;
  /** The system's dot (or ring), drawn whether or not its name shows. */
  marker: LabelBox;
}

/**
 * Chooses the names to show so that no name overlaps another name or any marker. Greedy: the
 * names take turns, fewer jumps from the centre first, then by name, then by id, and each is
 * shown when its box overlaps no marker and no name already shown. The centre (0 jumps) always
 * shows, without the check. Returns the ids to show.
 */
export function placeLabels(candidates: readonly LabelCandidate[]): Set<number> {
  const turns = [...candidates].sort(
    (a, b) => a.distance - b.distance || compareText(a.name, b.name) || a.id - b.id,
  );
  // Every marker is drawn, so every marker blocks names.
  const placed = candidates.map(({ marker }) => marker);
  const shown = new Set<number>();
  for (const { id, distance, box } of turns) {
    if (distance > 0 && placed.some((other) => overlaps(box, other))) continue;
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
