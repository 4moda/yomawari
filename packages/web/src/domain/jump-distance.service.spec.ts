import { describe, expect, it } from "vitest";
import { jumpDistance, jumpDistances } from "./jump-distance.service";

const gates = [
  { from: 1, to: 2 },
  { from: 2, to: 3 },
  { from: 3, to: 4 },
  { from: 1, to: 3 },
];

describe("jumpDistance", () => {
  it("counts the jumps of the shortest way, in either direction", () => {
    expect(jumpDistance(gates, 1, 4)).toBe(2);
    expect(jumpDistance(gates, 4, 2)).toBe(2);
    expect(jumpDistance(gates, 1, 1)).toBe(0);
  });

  it("is null without a way", () => {
    expect(jumpDistance(gates, 1, 9)).toBeNull();
  });
});

describe("jumpDistances", () => {
  it("counts the jumps to every system that can be reached", () => {
    expect([...jumpDistances(gates, 1)].sort(([a], [b]) => a - b)).toEqual([
      [1, 0],
      [2, 1],
      [3, 1],
      [4, 2],
    ]);
  });
});
