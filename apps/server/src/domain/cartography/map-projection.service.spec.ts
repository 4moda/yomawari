import { describe, expect, it } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { MapProjection } from "./map-projection.service";
import { createSolarSystem } from "./solar-system.entity";

/** Systems 1, 2, ... at the given position2D points. */
function systems(...points: [number, number][]) {
  return points.map(([x, y], i) =>
    createSolarSystem({
      id: toSystemId(i + 1),
      name: `S${String(i + 1)}`,
      securityStatus: 0.5,
      regionId: 1,
      constellationId: 1,
      position: { x: 0, y: 0, z: 0 },
      position2D: { x, y },
    }),
  );
}

// 100 x 50 with padding 5: the drawing area is 90 x 40, centred at (50, 25).
const projection = new MapProjection({ width: 100, height: 50, padding: 5 });

/** The projected points as [x, y] pairs. */
function project(...points: [number, number][]) {
  return projection.project(systems(...points)).points.map((p) => [p.x, p.y]);
}

describe("MapProjection", () => {
  it("fills the width of a wide map and centres it vertically, with y flipped", () => {
    // Y_DIRECTION = -1 (north is up, per the SDE coordinates of known systems): larger y is higher.
    const map = projection.project(systems([0, 0], [90, 20]));

    expect(map.scale).toBe(1);
    expect(map.points).toEqual([
      { systemId: 1, x: 5, y: 35 },
      { systemId: 2, x: 95, y: 15 },
    ]);
  });

  it("fills the height of a tall map and centres it horizontally", () => {
    expect(project([0, 0], [10, 80])).toEqual([
      [47.5, 45],
      [52.5, 5],
    ]);
  });

  it("handles negative coordinates away from zero", () => {
    // Box x -300..-120 (span 180), y -50..-10 (span 40): scale 0.5, height filled up to 20.
    expect(project([-300, -50], [-120, -10], [-210, -30])).toEqual([
      [5, 35],
      [95, 15],
      [50, 25],
    ]);
  });

  it("keeps the aspect ratio", () => {
    const map = projection.project(systems([0, 0], [180, 40]));

    expect(map.scale).toBe(0.5);
  });

  it("centres a single system", () => {
    const map = projection.project(systems([123, -456]));

    expect(map).toEqual({ scale: 1, points: [{ systemId: 1, x: 50, y: 25 }] });
  });

  it("centres systems that share one x", () => {
    expect(project([3, 0], [3, 40])).toEqual([
      [50, 45],
      [50, 5],
    ]);
  });

  it("centres systems that share one y", () => {
    expect(project([0, 7], [45, 7])).toEqual([
      [5, 25],
      [95, 25],
    ]);
  });

  it("leaves out systems without a position2D", () => {
    const unplaced = systems([10, 10]).map((s) => ({ ...s, id: toSystemId(2), position2D: null }));
    const map = projection.project([...systems([0, 0]), ...unplaced]);

    expect(map.points).toEqual([{ systemId: 1, x: 50, y: 25 }]);
  });

  it("returns no points for no systems", () => {
    expect(projection.project([])).toEqual({ scale: 1, points: [] });
  });

  it.each([
    { width: 100, height: 50, padding: 25 }, // no height left
    { width: 10, height: 50, padding: 6 }, // negative width left
    { width: 100, height: 50, padding: -1 },
    { width: 0, height: 50, padding: 0 },
    { width: Number.NaN, height: 50, padding: 0 },
    { width: Number.POSITIVE_INFINITY, height: 50, padding: 0 },
    { width: 100, height: 50, padding: Number.POSITIVE_INFINITY },
  ])("rejects a viewport without room to draw: %o", (viewport) => {
    expect(() => new MapProjection(viewport)).toThrow(RangeError);
  });
});
