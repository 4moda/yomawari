import { describe, expect, it } from "vitest";
import { universePaths } from "./universe-paths.service";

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
