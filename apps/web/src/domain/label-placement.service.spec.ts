import { describe, expect, it } from "vitest";
import { boxesOverlap, type LabelCandidate, placeLabels } from "./label-placement.service";

/**
 * A 40 x 10 name box at (left, top), with its marker far above, out of the way. Rank 0 stands for
 * the neighbourhood map's centre, which always shows.
 */
function label(id: number, name: string, rank: number, left: number, top = 0): LabelCandidate {
  const marker = { left, top: -100, width: 10, height: 10 };
  return { id, name, rank, always: rank === 0, box: { left, top, width: 40, height: 10 }, marker };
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

  it("prefers a lower rank, then the name, then the id", () => {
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

  it("hides a name over any dot, even one whose own name is hidden", () => {
    // B's name is hidden by A's; B's dot still sits under C's name.
    const b = { ...label(2, "B", 1, 30), marker: { left: 65, top: 2, width: 6, height: 6 } };

    expect(placeLabels([label(1, "A", 0, 0), b, label(3, "C", 2, 60)])).toEqual(new Set([1]));
  });

  it("always shows the centre's name, even over a dot", () => {
    const dot = { ...label(2, "B", 1, 100), marker: { left: 10, top: 2, width: 6, height: 6 } };

    expect(placeLabels([label(1, "A", 0, 0), dot])).toEqual(new Set([1, 2]));
  });

  it("places names without markers (region names) by rank alone, larger regions first", () => {
    const region = (id: number, name: string, systems: number, left: number): LabelCandidate => ({
      id,
      name,
      rank: -systems,
      box: { left, top: 0, width: 40, height: 10 },
    });

    expect(placeLabels([region(1, "Small", 5, 0), region(2, "Large", 90, 20)])).toEqual(
      new Set([2]),
    );
  });

  it("hides a rank-0 name over another's dot unless it is marked always", () => {
    const over = { ...label(1, "A", 0, 0), always: false };
    const dot = { ...label(2, "B", 1, 100), marker: { left: 10, top: 2, width: 6, height: 6 } };

    expect(placeLabels([over, dot])).toEqual(new Set([2]));
  });

  it("does not check a name against its own marker, which it sits beside", () => {
    const own = { ...label(1, "A", 1, 0), marker: { left: 10, top: 2, width: 6, height: 6 } };

    expect(placeLabels([own])).toEqual(new Set([1]));
  });

  it("shows nothing for no labels", () => {
    expect(placeLabels([])).toEqual(new Set());
  });

  it("tells whether two boxes overlap; touching is not overlapping", () => {
    const a = { left: 0, top: 0, width: 10, height: 10 };

    expect(boxesOverlap(a, { left: 5, top: 5, width: 10, height: 10 })).toBe(true);
    expect(boxesOverlap(a, { left: 10, top: 0, width: 10, height: 10 })).toBe(false);
    expect(boxesOverlap(a, { left: 0, top: 20, width: 10, height: 10 })).toBe(false);
  });
});
