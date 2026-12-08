import { describe, expect, it } from "vitest";
import {
  sovereigntyDotPaths,
  type SovereigntyRelation,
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

  it("draws each jump bridge between two systems as one segment, like a gate", () => {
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

    expect(jumpBridges).toBe("M10 20.5L50 60M30 40L50 60");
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
