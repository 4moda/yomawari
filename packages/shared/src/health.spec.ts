import { describe, expect, it } from "vitest";
import { HEALTH_PATH, isHealthResponse } from "./health";

describe("HEALTH_PATH", () => {
  it("lives under /api", () => {
    expect(HEALTH_PATH).toBe("/api/health");
  });
});

describe("isHealthResponse", () => {
  it("accepts an ok body", () => {
    expect(isHealthResponse({ status: "ok" })).toBe(true);
  });

  it.each([
    ["null", null],
    ["a string", "ok"],
    ["an empty object", {}],
    ["another status", { status: "down" }],
  ])("rejects %s", (_label, value) => {
    expect(isHealthResponse(value)).toBe(false);
  });
});
