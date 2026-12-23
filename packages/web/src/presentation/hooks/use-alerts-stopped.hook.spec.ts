import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAlertsStopped } from "./use-alerts-stopped.hook";

function show(muted = false) {
  const play = vi.fn();
  const sound = { ready: () => true, unlock: vi.fn(), subscribe: () => () => undefined, play };
  const hook = renderHook(
    (props: { ended: boolean; muted: boolean }) =>
      useAlertsStopped(props.ended, props.muted ? null : sound),
    { initialProps: { ended: false, muted } },
  );
  return { play, ...hook };
}

describe("useAlertsStopped", () => {
  it("tells of an ended login with one sound, until it is dismissed", () => {
    const { play, result, rerender } = show();
    expect(result.current.shown).toBe(false);

    rerender({ ended: true, muted: false });
    expect(result.current.shown).toBe(true);
    expect(play).toHaveBeenCalledExactlyOnceWith("stopped");

    act(() => {
      result.current.dismiss();
    });
    expect(result.current.shown).toBe(false);
  });

  it("is silent while muted, also when the sound is switched on later", () => {
    const { play, result, rerender } = show(true);
    rerender({ ended: true, muted: true });
    rerender({ ended: true, muted: false });
    expect(result.current.shown).toBe(true);
    expect(play).not.toHaveBeenCalled();
  });
});
