import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useActiveTab } from "./use-active-tab.hook";

/** jsdom has no locks: this one only steals, as the hook does. */
function stubLocks() {
  let takeFromHolder: ((reason: unknown) => void) | undefined;
  const request = vi.fn((_name: string, _options: LockOptions, run: () => Promise<void>) => {
    takeFromHolder?.(new DOMException("Stolen", "AbortError"));
    return new Promise<void>((resolve, reject) => {
      takeFromHolder = reject;
      void run().then(resolve);
    });
  });
  vi.stubGlobal("navigator", { locks: { request } });
  return { request, fail: (reason: unknown) => takeFromHolder?.(reason) };
}

afterEach(() => vi.unstubAllGlobals());

describe("useActiveTab", () => {
  it("hands over to the newest tab", async () => {
    const { request } = stubLocks();
    const first = renderHook(() => useActiveTab());
    expect(first.result.current).toBe(true);
    const second = renderHook(() => useActiveTab());
    await act(() => Promise.resolve());
    expect(first.result.current).toBe(false);
    expect(second.result.current).toBe(true);
    expect(request).toHaveBeenLastCalledWith(
      "yomawari:active-tab",
      { steal: true },
      expect.any(Function),
    );
  });

  it("stays active when the browser has no locks or refuses one", async () => {
    vi.stubGlobal("navigator", {});
    expect(renderHook(() => useActiveTab()).result.current).toBe(true);
    const { fail } = stubLocks();
    const { result } = renderHook(() => useActiveTab());
    await act(() => {
      fail(new DOMException("Not allowed", "SecurityError"));
      return Promise.resolve();
    });
    expect(result.current).toBe(true);
  });
});
