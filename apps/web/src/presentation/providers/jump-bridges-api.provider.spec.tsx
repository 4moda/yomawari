import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { JumpBridgesApi } from "../../application/jump-bridges-api.port";
import { JumpBridgesApiProvider, useJumpBridgesApi } from "./jump-bridges-api.provider";

const api: JumpBridgesApi = {
  get: () => Promise.resolve({ kind: "ok", value: { bridges: [] } }),
};

describe("JumpBridgesApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useJumpBridgesApi(), {
      wrapper: ({ children }) => (
        <JumpBridgesApiProvider api={api}>{children}</JumpBridgesApiProvider>
      ),
    });

    expect(result.current).toBe(api);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useJumpBridgesApi())).toThrow(/JumpBridgesApiProvider/);
    vi.restoreAllMocks();
  });
});
