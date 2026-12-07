import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { UniverseSource } from "../../application/universe-source.port";
import { UniverseSourceProvider, useUniverseSource } from "./universe-source.provider";

const source: UniverseSource = { load: () => Promise.reject(new Error("not used")) };

describe("UniverseSourceProvider", () => {
  it("gives the source to the components below it", () => {
    const { result } = renderHook(() => useUniverseSource(), {
      wrapper: ({ children }) => (
        <UniverseSourceProvider source={source}>{children}</UniverseSourceProvider>
      ),
    });

    expect(result.current).toBe(source);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useUniverseSource())).toThrow(/UniverseSourceProvider/);
    vi.restoreAllMocks();
  });
});
