import { act, fireEvent, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSoundLocked } from "./use-sound-locked.hook";

function fakeSound() {
  let ready = false;
  let changed: () => void = () => undefined;
  return {
    ready: () => ready,
    unlock: vi.fn(() => {
      ready = true;
      changed();
    }),
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => undefined;
    },
    play: vi.fn(),
  };
}

describe("useSoundLocked", () => {
  it("is locked until the first click or key press unlocks the sound", () => {
    const sound = fakeSound();
    const { result } = renderHook(() => useSoundLocked(sound, true));
    expect(result.current).toBe(true);

    act(() => {
      fireEvent.keyDown(window, { key: "a" });
    });
    expect(result.current).toBe(false);
    fireEvent.click(window);
    expect(sound.unlock).toHaveBeenCalledOnce();
  });

  it("unlocks on the click, not while the button is still held", () => {
    const sound = fakeSound();
    renderHook(() => useSoundLocked(sound, true));

    fireEvent.pointerDown(window);
    expect(sound.unlock).not.toHaveBeenCalled();
    act(() => {
      fireEvent.click(window);
    });
    expect(sound.unlock).toHaveBeenCalledOnce();
  });

  it("does nothing while no sound is wanted", () => {
    const sound = fakeSound();
    const { result } = renderHook(() => useSoundLocked(sound, false));

    fireEvent.click(window);
    expect(result.current).toBe(false);
    expect(sound.unlock).not.toHaveBeenCalled();
  });
});
