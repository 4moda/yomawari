import { describe, expect, it } from "vitest";
import { tileUniverseDots, universePaths } from "./universe-paths.service";

describe("universePaths", () => {
  it("draws each gate between two systems as one segment", () => {
    const { gates } = universePaths(
      [
        { id: 1, x: 10, y: 20.5, band: "high" },
        { id: 2, x: 30, y: 40, band: "low" },
        { id: 3, x: 50, y: 60, band: "null" },
      ],
      [
        { from: 1, to: 2 },
        { from: 2, to: 3 },
      ],
    );

    expect(gates).toBe("M10 20.5L30 40M30 40L50 60");
  });

  it("leaves out a gate with an end that is not on the map", () => {
    const { gates } = universePaths(
      [{ id: 1, x: 10, y: 20, band: "high" }],
      [{ from: 1, to: 31000005 }],
    );

    expect(gates).toBe("");
  });

  it("quadruples the bow when the bridge length doubles and caps the height at 15%", () => {
    const { jumpBridges } = universePaths(
      [0, 124, 248, 1000].map((y) => ({ id: y + 1, x: 0, y, band: "null" as const })),
      [],
      [
        { from: 1, to: 125 },
        { from: 1, to: 249 },
        { from: 1, to: 1001 },
      ],
    );

    expect(jumpBridges).toBe("M0 0Q6.2 62 0 124M0 0Q24.8 124 0 248M0 0Q300 500 0 1000");
  });

  it("bows away from a straight chain of gates on the same side in either direction", () => {
    const systems = [0, 62, 124].map((x) => ({ id: x + 1, x, y: 10, band: "high" as const }));
    const gates = [
      { from: 1, to: 63 },
      { from: 63, to: 125 },
    ];
    const forward = universePaths(systems, gates, [{ from: 1, to: 125 }]);
    expect(forward.gates).toBe("M0 10L62 10M62 10L124 10");
    expect(forward.jumpBridges).toBe("M0 10Q62 3.8 124 10");
    expect(universePaths(systems, gates, [{ from: 125, to: 1 }]).jumpBridges).toBe(
      "M124 10Q62 3.8 0 10",
    );
  });

  it("leaves out a jump bridge with an end that is not on the map", () => {
    const { jumpBridges } = universePaths(
      [{ id: 1, x: 10, y: 20, band: "high" }],
      [],
      [
        { from: 1, to: 31000005 },
        { from: 31000006, to: 1 },
      ],
    );

    expect(jumpBridges).toBe("");
  });

  it("has no jump bridges unless given", () => {
    expect(universePaths([{ id: 1, x: 10, y: 20, band: "high" }], []).jumpBridges).toBe("");
  });

  it("draws each system as a zero-length segment in the path of its band", () => {
    const { dots } = universePaths(
      [
        { id: 1, x: 10, y: 20, band: "high" },
        { id: 2, x: 30, y: 40, band: "high" },
        { id: 3, x: 50, y: 60.5, band: "null" },
      ],
      [],
    );

    expect(dots).toEqual({ high: "M10 20h0M30 40h0", low: "", null: "M50 60.5h0" });
  });
});

it("partitions the generated path without clipping, duplicating or dropping dots", () => {
  const input = "M1 1h0M85 5h0M50 2h0M3 1h0M5 90h0M1e-3 -2h0";
  const result = tileUniverseDots(input, { width: 100, height: 100 });
  const commands = (d: string) => d.split("M").filter(Boolean);
  expect(result.length).toBeGreaterThan(1);
  expect(result.flatMap(({ d }) => commands(d)).sort()).toEqual(commands(input).sort());
  expect(result.find(({ tile }) => tile === "4:0")?.d).toBe("M50 2h0");
  expect(tileUniverseDots("", { width: 100, height: 100 })).toEqual([]);
});
