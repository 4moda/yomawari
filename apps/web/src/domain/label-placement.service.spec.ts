import { describe, expect, it } from "vitest";
import { type LabelCandidate, placeLabels } from "./label-placement.service";

/** A 40 x 10 box at (left, top). */
function label(id: number, name: string, distance: number, left: number, top = 0): LabelCandidate {
  return { id, name, distance, box: { left, top, width: 40, height: 10 } };
}

describe("placeLabels", () => {
  it("shows every label when none overlap", () => {
    expect(
      placeLabels([label(1, "A", 0, 0), label(2, "B", 1, 50), label(3, "C", 1, 0, 20)]),
    ).toEqual(new Set([1, 2, 3]));
  });

  it("always shows the centre, even when it comes last", () => {
    expect(placeLabels([label(2, "Perimeter", 1, 10), label(1, "Jita", 0, 0)])).toEqual(
      new Set([1]),
    );
  });

  it("prefers fewer jumps from the centre, then the name, then the id", () => {
    expect(placeLabels([label(2, "Ikuchi", 2, 0), label(3, "Niyabainen", 1, 20)])).toEqual(
      new Set([3]),
    );
    expect(placeLabels([label(3, "Niyabainen", 1, 0), label(2, "Ikuchi", 1, 20)])).toEqual(
      new Set([2]),
    );
    expect(placeLabels([label(5, "Same", 1, 0), label(4, "Same", 1, 20)])).toEqual(new Set([4]));
  });

  it("checks against the shown labels only, so a hidden label hides nothing", () => {
    // B overlaps A and C, but A and C do not overlap each other.
    const shown = placeLabels([label(1, "A", 0, 0), label(2, "B", 1, 30), label(3, "C", 2, 60)]);

    expect(shown).toEqual(new Set([1, 3]));
  });

  it("does not count boxes that only touch as overlapping", () => {
    expect(
      placeLabels([label(1, "A", 0, 0), label(2, "B", 1, 40), label(3, "C", 1, 0, 10)]),
    ).toEqual(new Set([1, 2, 3]));
  });

  it("shows nothing for no labels", () => {
    expect(placeLabels([])).toEqual(new Set());
  });
});
