import { describe, expect, it } from "vitest";
import { reportRows, shipKey, shareRows, unlisted } from "./report-rows.service";
import type { ReportPilot, Sighting } from "./report.value";

const hurricane = { shipTypeId: 24702, shipGroupId: 419, shipName: "Hurricane" };
const perseverance = { shipTypeId: null, shipGroupId: null, shipName: "Perseverance" };
const pilot = (characterId: number | null, name: string | null) =>
  ({ ...hurricane, characterId, name }) as ReportPilot;

const sighting: Sighting = {
  at: 0,
  count: 10,
  ships: [
    { ...perseverance, count: 6 },
    { ...hurricane, count: 4 },
  ],
  pilots: [pilot(1, null), pilot(null, "Some Pilot"), pilot(null, null)],
};
const summary = (byShip: boolean) =>
  reportRows(sighting, byShip).map((row) =>
    row.kind === "pilot"
      ? [row.pilot.name ?? row.pilot.characterId, row.count]
      : [row.ship.shipName, row.count],
  );

describe("reportRows", () => {
  it("lists known pilots one by one, then the rest by ship", () => {
    expect(summary(false)).toEqual([
      [1, 1],
      ["Some Pilot", 1],
      ["Perseverance", 6],
      ["Hurricane", 2],
    ]);
  });

  it("sums up everyone by ship for a fleet", () => {
    expect(summary(true)).toEqual([
      ["Perseverance", 6],
      ["Hurricane", 4],
    ]);
  });

  it("tells ships apart by type, or by name without one", () => {
    expect([hurricane, perseverance].map(shipKey)).toEqual([24702, "Perseverance"]);
  });
});

describe("shareRows", () => {
  it("halves the lines and gives what one side does not need to the other", () => {
    expect(shareRows(10, 10, 8)).toEqual([4, 4]);
    expect(shareRows(10, 1, 8)).toEqual([7, 1]);
    expect(shareRows(2, 10, 8)).toEqual([2, 6]);
    expect(shareRows(0, 3, 8)).toEqual([0, 3]);
  });
});

describe("unlisted", () => {
  const rows = reportRows(sighting, false);

  it("counts those without a row", () => {
    expect(unlisted(sighting, rows.slice(0, 2), false)).toBe(8);
  });

  it("does not add intel's pilots and ships, which may be the same", () => {
    expect(unlisted(sighting, rows, true)).toBe(10 - 8);
  });
});
