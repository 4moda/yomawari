import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOVER_DELAY_MS, useMapHover } from "./use-map-hover.hook";

const anchor = () => ({ point: { x: 0, y: 0 }, frame: { width: 800, height: 600 } });

describe("useMapHover", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the pointed system after a delay, and the focused one at once", () => {
    const { result } = renderHook(useMapHover);

    act(() => {
      result.current.point(1, anchor);
    });
    act(() => {
      vi.advanceTimersByTime(HOVER_DELAY_MS - 1);
    });
    expect(result.current.shown).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.shown?.id).toBe(1);

    act(() => {
      result.current.show({ id: 2, at: anchor() });
    });
    expect(result.current.shown?.id).toBe(2);
  });

  it("asks where a system is only when the pointer moves to another one", () => {
    const { result } = renderHook(useMapHover);
    const locate = vi.fn(anchor);

    act(() => {
      result.current.point(1, locate);
      result.current.point(1, locate);
      result.current.point(2, locate);
    });

    expect(locate).toHaveBeenCalledTimes(2);
  });

  it("forgets a pointed system when hidden before the delay", () => {
    const { result } = renderHook(useMapHover);

    act(() => {
      result.current.point(1, anchor);
      result.current.hide();
    });
    act(() => {
      vi.advanceTimersByTime(HOVER_DELAY_MS);
    });

    expect(result.current.shown).toBeNull();
  });
});
