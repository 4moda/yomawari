import { describe, expect, it } from "vitest";
import { NEIGHBORHOOD_PATH } from "./map";

describe("NEIGHBORHOOD_PATH", () => {
  it("lives under /api/map", () => {
    expect(NEIGHBORHOOD_PATH).toBe("/api/map/neighborhood");
  });
});
