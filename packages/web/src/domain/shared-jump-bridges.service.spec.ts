import { describe, expect, it } from "vitest";
import { shareJumpBridges, type PilotJumpBridges } from "./shared-jump-bridges.service";

const pilot = (
  name: string,
  status: PilotJumpBridges["status"],
  ...pairs: [number, number][]
): PilotJumpBridges => ({ name, status, pairs });

describe("shareJumpBridges", () => {
  it("tells the links of everyone from those only some can use", () => {
    expect(
      shareJumpBridges([
        pilot("A", "ok", [1, 2], [3, 4]),
        pilot("B", "ok", [1, 2]),
        pilot("C", "failed", [1, 2]),
      ]),
    ).toEqual({
      everyone: [[1, 2]],
      partial: [{ from: 3, to: 4, usable: ["A"], unusable: ["B"], unknown: ["C"] }],
    });
  });

  it("does not count what a list that is still loading lacks", () => {
    expect(shareJumpBridges([pilot("A", "ok", [1, 2]), pilot("B", "loading", [5, 6])])).toEqual({
      everyone: [[1, 2]],
      partial: [{ from: 5, to: 6, usable: ["B"], unusable: ["A"], unknown: [] }],
    });
  });
});
