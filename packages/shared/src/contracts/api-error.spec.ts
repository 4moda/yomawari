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
  it.each([
    "badRequest",
    "unauthorized",
    "forbidden",
    "notFound",
    "internal",
    "unavailable",
  ] as const)("accepts a %s body", (code) => {
    expect(isApiErrorResponse(apiError(code, "message"))).toBe(true);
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

describe("retryAt and reason", () => {
  it("keeps retryAt only when given, and requires a string", () => {
    const error = apiError("unavailable", "blocked", "2026-12-12T13:00:00.000Z");

    expect(error.error.retryAt).toBe("2026-12-12T13:00:00.000Z");
    expect(isApiErrorResponse(error)).toBe(true);
    expect(apiError("unavailable", "down").error).not.toHaveProperty("retryAt");
    expect(isApiErrorResponse({ error: { code: "unavailable", message: "", retryAt: 1 } })).toBe(
      false,
    );
  });

  it("keeps reason only when given, and accepts only known reasons", () => {
    const error = apiError("forbidden", "scope missing", { reason: "scopeMissing" });

    expect(error.error.reason).toBe("scopeMissing");
    expect(isApiErrorResponse(error)).toBe(true);
    expect(apiError("forbidden", "no").error).not.toHaveProperty("reason");
    expect(isApiErrorResponse({ error: { code: "forbidden", message: "", reason: "other" } })).toBe(
      false,
    );
  });
});
