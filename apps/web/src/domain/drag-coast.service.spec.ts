import { describe, expect, it } from "vitest";
import { COAST_MS, coastBy, easeCoast } from "./drag-coast.service";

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
    expect(coastBy(moves(1000, 1), 1100, 1)).toBeNull();
    const pinch = moves(1000, 1).map((move, i) => ({ ...move, k: 1 + i / 10 }));
    expect(coastBy(pinch, 1000, 1)).toBeNull();
    expect(coastBy([], 1000, 1)).toBeNull();
  });

  it("eases from the release speed to a stop at the end of the glide", () => {
    expect(easeCoast(0)).toBe(0);
    expect(easeCoast(1)).toBeCloseTo(1);
    // The speed at the start (way per ms) matches the release: the full way over COAST_MS.
    const way = 100 * (1 - Math.exp(-4));
    expect(((easeCoast(1e-6) / 1e-6) * way) / COAST_MS).toBeCloseTo(1, 3);
  });
});
