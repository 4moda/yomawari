import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFollowPlayer } from "./use-follow-player.hook";

describe("useFollowPlayer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("is on until switched off, and remembers the choice", () => {
    const first = renderHook(() => useFollowPlayer());
    expect(first.result.current[0]).toBe(true);

    act(() => {
      first.result.current[1](false);
    });
    expect(first.result.current[0]).toBe(false);
    expect(renderHook(() => useFollowPlayer()).result.current[0]).toBe(false);

    act(() => {
      first.result.current[1](true);
    });
    expect(renderHook(() => useFollowPlayer()).result.current[0]).toBe(true);
  });

  it("still switches when the browser refuses localStorage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useFollowPlayer());

    act(() => {
      result.current[1](false);
    });

    expect(result.current[0]).toBe(false);
  });
});
