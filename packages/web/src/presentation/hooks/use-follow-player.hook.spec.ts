import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFollowPlayer } from "./use-follow-player.hook";

describe("useFollowPlayer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const show = (ids: number[]) =>
    renderHook(({ characters }) => useFollowPlayer(characters), {
      initialProps: { characters: ids },
    });

  it("follows the main character until switched off, and remembers the choice", () => {
    const first = show([1]);
    expect(first.result.current[0]).toBe(1);

    act(() => {
      first.result.current[1](null);
    });
    expect(first.result.current[0]).toBeNull();
    expect(show([1]).result.current[0]).toBeNull();

    act(() => {
      first.result.current[1](1);
    });
    // Whoever is the main one next time.
    expect(show([3]).result.current[0]).toBe(3);
  });

  it("keeps the main character when others are added, and nobody when the followed one goes", () => {
    const { result, rerender } = show([1]);
    rerender({ characters: [1, 2] });
    expect(result.current[0]).toBe(1);
    act(() => {
      result.current[1](2);
    });
    expect(result.current[0]).toBe(2);
    expect(show([1, 2]).result.current[0]).toBe(2);
    rerender({ characters: [1] });
    expect(result.current[0]).toBeNull();
  });

  it("still switches when the browser refuses localStorage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = show([1]);

    act(() => {
      result.current[1](null);
    });

    expect(result.current[0]).toBeNull();
  });
});
