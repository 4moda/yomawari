import { describe, expect, it } from "vitest";
import { ORBITS_MAX, placeReports, REPORT_DETAIL_FROM } from "./report-layout.service";
import type { Report } from "./report.value";

const view = {
  k: REPORT_DETAIL_FROM,
  x: 0,
  y: 0,
  unit: 1,
  area: { left: 0, top: 0, width: 1000, height: 1000 },
};
const enemies = (systemId: number, at: number): Report => ({
  systemId,
  source: "zkillboard",
  enemies: { at, count: 1, ships: [], pilots: [] },
  losses: null,
});

describe("placeReports", () => {
  it("places the reports of systems on the map, in the order of their ids", () => {
    const systems = new Map([
      [1, { x: 10, y: 20 }],
      [2, { x: 900, y: 20 }],
    ]);

    const placed = placeReports(view, systems, [enemies(1, 2), enemies(2, 1), enemies(3, 3)]);

    expect(placed.map((p) => [p.report.systemId, p.x, p.detailed, p.orbiting])).toEqual([
      [1, 10, true, true],
      [2, 900, true, false], // off the screen at 4x
    ]);
  });

  it("is only dots when zoomed far out", () => {
    const placed = placeReports({ ...view, k: 1 }, new Map([[1, { x: 1, y: 1 }]]), [enemies(1, 1)]);

    expect(placed).toMatchObject([{ detailed: false, orbiting: false }]);
  });

  it("moves only the newest on screen", () => {
    const reports = Array.from({ length: ORBITS_MAX + 2 }, (_, i) => enemies(i, i));
    const systems = new Map(reports.map((r) => [r.systemId, { x: 1, y: 1 }]));

    const placed = placeReports(view, systems, reports);

    expect(placed.filter((p) => p.orbiting)).toHaveLength(ORBITS_MAX);
    // The two oldest (ids 0 and 1) stand still.
    expect(placed.slice(0, 2).map((p) => p.orbiting)).toEqual([false, false]);
  });
});
