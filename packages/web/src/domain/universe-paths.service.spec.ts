import { describe, expect, it } from "vitest";
import {
  activityDotPaths,
  allDotsPath,
  sovereigntyDotPaths,
  type SovereigntyRelation,
  type SystemActivityCounts,
  tileUniverseDots,
  universePaths,
} from "./universe-paths.service";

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

  it("draws each jump bridge between two systems as one quadratic curve", () => {
    const { jumpBridges } = universePaths(
      [
        { id: 1, x: 10, y: 20.5, band: "high" },
        { id: 2, x: 30, y: 40, band: "low" },
        { id: 3, x: 50, y: 60, band: "null" },
      ],
      [],
      [
        { from: 1, to: 3 },
        { from: 2, to: 3 },
      ],
    );

    expect(jumpBridges).toBe("M10 20.5Q44.8125 25.25 50 60M30 40Q47.5 42.5 50 60");
  });

  it("bows away from a straight chain of gates on the same side in either direction", () => {
    const systems = [0, 40, 80].map((x) => ({ id: x + 1, x, y: 10, band: "high" as const }));
    const gates = [
      { from: 1, to: 41 },
      { from: 41, to: 81 },
    ];
    const forward = universePaths(systems, gates, [{ from: 1, to: 81 }]);
    expect(forward.gates).toBe("M0 10L40 10M40 10L80 10");
    expect(forward.jumpBridges).toBe("M0 10Q40 -20 80 10");
    expect(universePaths(systems, gates, [{ from: 81, to: 1 }]).jumpBridges).toBe(
      "M80 10Q40 -20 0 10",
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

describe("sovereigntyDotPaths", () => {
  it("groups each system into its sovereignty relation path or unheld", () => {
    const systems = [
      { id: 1, x: 10, y: 20, band: "null" as const },
      { id: 2, x: 30, y: 40.5, band: "null" as const },
      { id: 3, x: 50, y: 60, band: "null" as const },
      { id: 4, x: 70, y: 80, band: "high" as const },
      { id: 5, x: 90, y: 100, band: "null" as const },
    ];
    const relations = new Map<number, SovereigntyRelation>([
      [1, "friendly"],
      [2, "hostile"],
      [3, "neutral"],
      [5, "friendly"],
      [999, "hostile"], // ignored: not in systems
    ]);

    expect(sovereigntyDotPaths(systems, relations)).toEqual({
      friendly: "M10 20h0M90 100h0",
      hostile: "M30 40.5h0",
      neutral: "M50 60h0",
      unheld: "M70 80h0",
    });
  });

  it("places every system in unheld when relations are empty", () => {
    const dots = sovereigntyDotPaths(
      [
        { id: 1, x: 10, y: 20, band: "high" },
        { id: 2, x: 30, y: 40, band: "null" },
      ],
      new Map(),
    );

    expect(dots).toEqual({
      friendly: "",
      hostile: "",
      neutral: "",
      unheld: "M10 20h0M30 40h0",
    });
  });
});

describe("activityDotPaths", () => {
  const counts = (part: Partial<SystemActivityCounts> = {}): SystemActivityCounts => ({
    shipJumps: part.shipJumps ?? 0,
    shipKills: part.shipKills ?? 0,
    podKills: part.podKills ?? 0,
    npcKills: part.npcKills ?? 0,
  });

  it("classifies systems into flashpoint, hot, busy, and quiet tiers", () => {
    const systems = [
      { id: 1, x: 10, y: 10, band: "low" as const }, // flashpoint: 3 + 2 = 5
      { id: 2, x: 20, y: 20, band: "low" as const }, // hot: 2 + 2 = 4
      { id: 3, x: 30, y: 30, band: "high" as const }, // busy: shipJumps >= 10
      { id: 4, x: 40, y: 40, band: "null" as const }, // busy: npcKills >= 20
      { id: 5, x: 50, y: 50, band: "high" as const }, // quiet: below thresholds (9 jumps, 19 npc)
      { id: 6, x: 60, y: 60, band: "null" as const }, // quiet: absent from map
    ];
    const activity = new Map<number, SystemActivityCounts>([
      [1, counts({ shipKills: 3, podKills: 2, shipJumps: 100 })],
      [2, counts({ shipKills: 2, podKills: 2 })],
      [3, counts({ shipJumps: 10 })],
      [4, counts({ npcKills: 20 })],
      [5, counts({ shipJumps: 9, npcKills: 19 })],
      [999, counts({ shipKills: 50 })], // ignored: not in systems
    ]);

    expect(activityDotPaths(systems, activity)).toEqual({
      flashpoint: "M10 10h0",
      hot: "M20 20h0",
      busy: "M30 30h0M40 40h0",
      quiet: "M50 50h0M60 60h0",
    });
  });

  it("places every system in quiet when activity is empty", () => {
    expect(
      activityDotPaths(
        [
          { id: 1, x: 10, y: 20, band: "high" },
          { id: 2, x: 30, y: 40.5, band: "null" },
        ],
        new Map(),
      ),
    ).toEqual({
      flashpoint: "",
      hot: "",
      busy: "",
      quiet: "M10 20h0M30 40.5h0",
    });
  });
});

describe("allDotsPath", () => {
  it("combines every system into one zero-length dot path", () => {
    expect(
      allDotsPath([
        { id: 1, x: 10, y: 20, band: "high" },
        { id: 2, x: 30, y: 40.5, band: "null" },
      ]),
    ).toBe("M10 20h0M30 40.5h0");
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
