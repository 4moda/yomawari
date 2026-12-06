import { describe, expect, it } from "vitest";
import { apiError, isApiErrorResponse } from "./api-error";

describe("apiError", () => {
  it("wraps the code and message", () => {
    expect(apiError("notFound", "no such system")).toEqual({
      error: { code: "notFound", message: "no such system" },
    });
  });
});

describe("isApiErrorResponse", () => {
  it("accepts an error body", () => {
    expect(isApiErrorResponse(apiError("badRequest", "bad"))).toBe(true);
  });

  it.each([
    ["null", null],
    ["a string", "error"],
    ["a body without error", { status: "ok" }],
    ["error null", { error: null }],
    ["an unknown code", { error: { code: "teapot", message: "x" } }],
    ["no message", { error: { code: "notFound" } }],
  ])("rejects %s", (_label, value) => {
    expect(isApiErrorResponse(value)).toBe(false);
  });
});
