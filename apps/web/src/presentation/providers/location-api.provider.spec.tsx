import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { LocationApi } from "../../application/location-api.port";
import { LocationApiProvider, useLocationApi } from "./location-api.provider";

const api: LocationApi = {
  current: () => Promise.resolve({ kind: "error", code: "forbidden", reason: "scopeMissing" }),
};

describe("LocationApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useLocationApi(), {
      wrapper: ({ children }) => <LocationApiProvider api={api}>{children}</LocationApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useLocationApi())).toThrow(/LocationApiProvider/);
    vi.restoreAllMocks();
  });
});
