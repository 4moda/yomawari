import { describe, expect, it } from "vitest";
import {
  COAST_MS,
  coastBy,
  DRAG_HISTORY_MS,
  easeCoast,
  recordDragMove,
} from "./drag-coast.service";

/** Moves every 10 ms up to `now`, `speed` units per ms to the right, at zoom `k`. */
function moves(now: number, speed: number, k = 1) {
  return [40, 30, 20, 10, 0].map((ago) => ({ time: now - ago, x: (now - ago) * speed, y: 0, k }));
}

describe("coastBy", () => {
  it("coasts on in the direction of the release, about its speed times the time constant", () => {
    const by = coastBy(moves(1000, 1), 1000, 1);

    expect(by?.y).toBe(0);
    expect(by?.x).toBeCloseTo(100 * (1 - Math.exp(-4)));
  });

  it("does not coast after a slow drag, a still hold before the release, or a pinch", () => {
    expect(coastBy(moves(1000, 0.2), 1000, 1)).toBeNull();
    // 0.5 units a ms is 0.25 px a ms at 2 units a pixel: too slow.
    expect(coastBy(moves(1000, 0.5), 1000, 2)).toBeNull();
    // All 5 moves are within 100 ms (40 ms span >= 10 ms), but held still for 60 ms (> 50 ms).
    expect(coastBy(moves(1000, 1), 1060, 1)).toBeNull();
    const pinch = moves(1000, 1).map((move, i) => ({ ...move, k: 1 + i / 10 }));
    expect(coastBy(pinch, 1000, 1)).toBeNull();
    // A pinch that returned to its starting scale before release still counts as a pinch.
    const roundTripPinch = moves(1000, 1).map((move, i) => ({ ...move, k: i === 2 ? 1.5 : 1 }));
    expect(coastBy(roundTripPinch, 1000, 1)).toBeNull();
    expect(coastBy([], 1000, 1)).toBeNull();
  });

  it("ignores moves older than 100 ms", () => {
    const stale = { time: 800, x: -5000, y: 0, k: 1 };
    const by = coastBy([stale, ...moves(1000, 1)], 1000, 1);

    expect(by?.y).toBe(0);
    expect(by?.x).toBeCloseTo(100 * (1 - Math.exp(-4)));
    expect(coastBy([stale, ...moves(1000, 0.1)], 1000, 1)).toBeNull();
  });

  it("does not coast when the drag is too brief or the unit or speed is invalid", () => {
    // 5 ms between first and last move: below the 10 ms minimum window.
    expect(
      coastBy(
        [
          { time: 995, x: 0, y: 0, k: 1 },
          { time: 1000, x: 100, y: 0, k: 1 },
        ],
        1000,
        1,
      ),
    ).toBeNull();
    expect(coastBy(moves(1000, 1), 1000, 0)).toBeNull();
    expect(coastBy(moves(1000, 1), 1000, -1)).toBeNull();
    expect(coastBy(moves(1000, 1), 1000, Number.NaN)).toBeNull();
    expect(coastBy(moves(1000, 1), 1000, Number.POSITIVE_INFINITY)).toBeNull();
    expect(
      coastBy(
        [
          { time: 960, x: Number.NaN, y: 0, k: 1 },
          { time: 1000, x: 100, y: 0, k: 1 },
        ],
        1000,
        1,
      ),
    ).toBeNull();
  });

  it("eases from the release speed to a stop at the end of the glide", () => {
    expect(easeCoast(0)).toBe(0);
    expect(easeCoast(1)).toBeCloseTo(1);
    // The speed at the start (way per ms) matches the release: the full way over COAST_MS.
    const way = 100 * (1 - Math.exp(-4));
    expect(((easeCoast(1e-6) / 1e-6) * way) / COAST_MS).toBeCloseTo(1, 3);
  });
});

describe("recordDragMove", () => {
  it("drops moves older than DRAG_HISTORY_MS and appends the new move without mutating input", () => {
    const existing = [
      { time: 1000 - DRAG_HISTORY_MS - 1, x: 0, y: 0, k: 1 },
      { time: 1000 - DRAG_HISTORY_MS, x: 10, y: 0, k: 1 },
      { time: 980, x: 20, y: 0, k: 1 },
    ];
    const next = { time: 1000, x: 30, y: 0, k: 1 };

    const result = recordDragMove(existing, next);

    expect(result).toEqual([
      { time: 1000 - DRAG_HISTORY_MS, x: 10, y: 0, k: 1 },
      { time: 980, x: 20, y: 0, k: 1 },
      next,
    ]);
    expect(existing).toHaveLength(3);
  });
});
