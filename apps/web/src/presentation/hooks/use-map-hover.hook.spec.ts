import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOVER_DELAY_MS, useMapHover } from "./use-map-hover.hook";

const system = (id: number) => ({ id, place: { left: 0, top: 0 } });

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
      result.current.point(system(1));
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
      result.current.show(system(2));
    });
    expect(result.current.shown?.id).toBe(2);
  });

  it("forgets a pointed system when hidden before the delay", () => {
    const { result } = renderHook(useMapHover);

    act(() => {
      result.current.point(system(1));
      result.current.hide();
    });
    act(() => {
      vi.advanceTimersByTime(HOVER_DELAY_MS);
    });

    expect(result.current.shown).toBeNull();
  });
});
