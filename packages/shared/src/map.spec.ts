import { describe, expect, it } from "vitest";
import {
  NEIGHBORHOOD_PATH,
  SYSTEM_SEARCH_MAX_RESULTS,
  SYSTEM_SEARCH_MIN_LENGTH,
  SYSTEM_SEARCH_PATH,
} from "./map";

describe("NEIGHBORHOOD_PATH", () => {
  it("lives under /api/map", () => {
    expect(NEIGHBORHOOD_PATH).toBe("/api/map/neighborhood");
  });
});

describe("system search", () => {
  it("lives under /api/systems and returns up to 10 systems for 2 characters or more", () => {
    expect(SYSTEM_SEARCH_PATH).toBe("/api/systems/search");
    expect(SYSTEM_SEARCH_MIN_LENGTH).toBe(2);
    expect(SYSTEM_SEARCH_MAX_RESULTS).toBe(10);
  });
});
