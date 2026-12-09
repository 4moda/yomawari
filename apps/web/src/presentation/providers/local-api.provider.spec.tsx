import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LocalApi } from "../../application/local-api.port";
import { LocalApiProvider, useLocalApi } from "./local-api.provider";

const api: LocalApi = {
  analyze: () =>
    Promise.resolve({
      kind: "ok",
      value: {
        verdict: "safe",
        reasons: [],
        pilots: [],
        gangs: [],
        personalized: false,
        analyzedAt: "2026-12-09T09:15:00.000Z",
      },
    }),
};

describe("LocalApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useLocalApi(), {
      wrapper: ({ children }) => <LocalApiProvider api={api}>{children}</LocalApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useLocalApi())).toThrow(/LocalApiProvider/);
    vi.restoreAllMocks();
  });
});
