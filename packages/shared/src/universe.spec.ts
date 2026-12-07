import { describe, expect, it } from "vitest";
import { UNIVERSE_FORMAT_VERSION } from "./universe";

describe("universe file", () => {
  it("is format version 2", () => {
    expect(UNIVERSE_FORMAT_VERSION).toBe(2);
  });
});
