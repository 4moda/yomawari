import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ThreatApi } from "../../application/threat-api.port";
import { ThreatApiProvider, useThreatApi } from "./threat-api.provider";

const api: ThreatApi = {
  gangs: () =>
    Promise.resolve({ kind: "ok", value: { gangs: [], observedAt: "2026-12-09T09:35:00.000Z" } }),
};

describe("ThreatApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useThreatApi(), {
      wrapper: ({ children }) => <ThreatApiProvider api={api}>{children}</ThreatApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useThreatApi())).toThrow(/ThreatApiProvider/);
    vi.restoreAllMocks();
  });
});
