import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { IntelApi } from "../../application/intel-api.port";
import { IntelApiProvider, useIntelApi } from "./intel-api.provider";

const api: IntelApi = {
  reports: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
};

describe("IntelApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useIntelApi(), {
      wrapper: ({ children }) => <IntelApiProvider api={api}>{children}</IntelApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useIntelApi())).toThrow(/IntelApiProvider/);
    vi.restoreAllMocks();
  });
});
