/** A box on the screen: its top-left corner, width and height (y points down). */
export interface LabelBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A name on a map: where its text and its marker are, and what decides its turn. */
export interface LabelCandidate {
  id: number;
  name: string;
  /**
   * Lower ranks take their turn first. On the neighbourhood map, the jumps from the centre; on
   * the universe map, minus the systems of the region (larger regions first), or 0 for systems.
   */
  rank: number;
  /** Shown without the overlap check (the centre of the neighbourhood map). */
  always?: boolean;
  /** The text of the name only. */
  box: LabelBox;
  /** The dot (or ring) of the name, drawn whether or not its name shows. None for a region. */
  marker?: LabelBox;
}

/**
 * Chooses the names to show so that no name overlaps another name or any marker. Greedy: the
 * names take turns, lower rank first, then by name, then by id, and each is shown when its box
 * overlaps no marker and no name already shown. A name marked `always` shows without the check.
 * Returns the ids to show.
 */
export function placeLabels(candidates: readonly LabelCandidate[]): Set<number> {
  const turns = [...candidates].sort(
    (a, b) => a.rank - b.rank || compareText(a.name, b.name) || a.id - b.id,
  );
  // Every marker is drawn, so every marker blocks names.
  const placed = candidates.flatMap(({ marker }) => (marker === undefined ? [] : [marker]));
  const shown = new Set<number>();
  for (const { id, always = false, box } of turns) {
    if (!always && placed.some((other) => boxesOverlap(box, other))) continue;
    placed.push(box);
    shown.add(id);
  }
  return shown;
}

/** Boxes that only touch do not overlap. */
export function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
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
