import { describe, expect, it } from "vitest";
import { toCharacterId } from "./character-id.value";

describe("toCharacterId", () => {
  it("accepts a positive integer", () => {
    expect(toCharacterId(90000001)).toBe(90000001);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects %s", (value) => {
    expect(() => toCharacterId(value)).toThrow(RangeError);
  });
});
