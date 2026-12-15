import { describe, expect, it } from "vitest";
import { HEALTH_PATH, isHealthResponse } from "./health";

describe("HEALTH_PATH", () => {
  it("lives under /api", () => {
    expect(HEALTH_PATH).toBe("/api/health");
  });
});

describe("isHealthResponse", () => {
  it("accepts an ok body with version", () => {
    expect(isHealthResponse({ status: "ok", version: "dev" })).toBe(true);
  });

  it.each([
    ["null", null],
    ["a string", "ok"],
    ["an empty object", {}],
    ["missing version", { status: "ok" }],
    ["non-string version", { status: "ok", version: 1 }],
    ["another status", { status: "down", version: "dev" }],
  ])("rejects %s", (_label, value) => {
    expect(isHealthResponse(value)).toBe(false);
  });
});
