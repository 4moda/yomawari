import { describe, expect, it } from "vitest";
import { createStanding, relationOfStanding, STANDING_MAX, STANDING_MIN } from "./standing.value";

describe("createStanding", () => {
  it.each([STANDING_MIN, -5.5, -0.1, 0, 0.1, 5, STANDING_MAX])("accepts %s", (value) => {
    expect(createStanding(value)).toBe(value);
  });

  it.each([-10.1, 10.1, -11, 11, Number.NaN, Infinity, -Infinity])("rejects %s", (value) => {
    expect(() => createStanding(value)).toThrow(RangeError);
  });
});

describe("relationOfStanding", () => {
  it.each([
    [10, "friendly"],
    [0.1, "friendly"],
    [0, "neutral"],
    [-0, "neutral"],
    [-0.1, "hostile"],
    [-10, "hostile"],
  ] as const)("maps %s to %s", (value, relation) => {
    expect(relationOfStanding(createStanding(value))).toBe(relation);
  });
});
