import { describe, expect, it } from "vitest";
import { toSystemId } from "./system-id.value";

describe("toSystemId", () => {
  it("accepts a positive integer", () => {
    expect(toSystemId(30000142)).toBe(30000142);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects %s", (value) => {
    expect(() => toSystemId(value)).toThrow(RangeError);
  });
});
