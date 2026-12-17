import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import { DiplomacyApiProvider, useDiplomacyApi } from "./diplomacy-api.provider";

const api: DiplomacyApi = {
  holder: () => Promise.resolve({ kind: "ok", value: { holder: null } }),
  sovereignty: () => Promise.resolve({ kind: "ok", value: { systems: [], personalized: false } }),
};

describe("DiplomacyApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useDiplomacyApi(), {
      wrapper: ({ children }) => <DiplomacyApiProvider api={api}>{children}</DiplomacyApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useDiplomacyApi())).toThrow(/DiplomacyApiProvider/);
    vi.restoreAllMocks();
  });
});
