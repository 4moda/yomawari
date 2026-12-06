import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MapApi } from "../../application/map-api.port";
import { MapApiProvider, useMapApi } from "./map-api.provider";

const api: MapApi = {
  searchSystems: () => Promise.resolve({ kind: "ok", value: { systems: [] } }),
  neighborhood: () => Promise.resolve({ kind: "error", code: "notFound" }),
};

describe("MapApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useMapApi(), {
      wrapper: ({ children }) => <MapApiProvider api={api}>{children}</MapApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useMapApi())).toThrow(/MapApiProvider/);
    vi.restoreAllMocks();
  });
});
