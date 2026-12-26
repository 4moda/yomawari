import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useShownCharacter } from "./use-shown-character.hook";

afterEach(() => {
  window.localStorage.clear();
});

describe("useShownCharacter", () => {
  it("starts with everyone, and remembers the character that was chosen", () => {
    const { result } = renderHook(() => useShownCharacter([1, 2]));
    expect(result.current[0]).toBeNull();
    act(() => {
      result.current[1](2);
    });
    expect(result.current[0]).toBe(2);
    expect(renderHook(() => useShownCharacter([1, 2])).result.current[0]).toBe(2);
    act(() => {
      result.current[1](null);
    });
    expect(renderHook(() => useShownCharacter([1, 2])).result.current[0]).toBeNull();
  });

  it("shows everyone when the chosen character has gone", () => {
    window.localStorage.setItem("yomawari.shown-character", "3");
    expect(renderHook(() => useShownCharacter([1, 2])).result.current[0]).toBeNull();
  });
});
