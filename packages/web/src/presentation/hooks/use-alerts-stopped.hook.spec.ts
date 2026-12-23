import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STOP_GRACE_MS, STOP_SOUND_GAP_MS, useAlertsStopped } from "./use-alerts-stopped.hook";

const first = {
  characterId: 91000001 as number | null,
  working: true,
  sessionEnded: false,
  muted: false,
};

function show(over: Partial<typeof first> = {}) {
  const play = vi.fn();
  const sound = { ready: () => true, unlock: vi.fn(), subscribe: () => () => undefined, play };
  let props = { ...first, ...over };
  const hook = renderHook(
    ({ muted, ...options }: typeof first) =>
      useAlertsStopped({ ...options, background: null }, muted ? null : sound),
    { initialProps: props },
  );
  return {
    result: hook.result,
    play,
    change: (next: Partial<typeof first>) => {
      props = { ...props, ...next };
      hook.rerender(props);
    },
  };
}

const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe("useAlertsStopped", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is off at once and silent where the alerts never worked", () => {
    const { result, play } = show({ working: false });

    expect(result.current.off).toBe(true);
    wait(STOP_GRACE_MS);
    expect(play).not.toHaveBeenCalled();
  });

  it("sounds once when working alerts stop for good, not for a moment's failure", () => {
    const { result, play, change } = show();
    change({ working: false });
    wait(STOP_GRACE_MS - 1);
    expect(result.current.off).toBe(false);
    change({ working: true });
    wait(STOP_GRACE_MS);
    expect(play).not.toHaveBeenCalled();

    change({ working: false });
    wait(STOP_GRACE_MS);
    expect(result.current.off).toBe(true);
    wait(STOP_SOUND_GAP_MS);
    expect(play).toHaveBeenCalledExactlyOnceWith("stopped");
  });

  it("does not keep sounding while the alerts come and go", () => {
    const { result, play, change } = show();
    const stop = () => {
      change({ working: true });
      change({ working: false });
      wait(STOP_GRACE_MS);
    };
    stop();
    stop();
    expect(result.current.off).toBe(true);
    expect(play).toHaveBeenCalledOnce();

    wait(STOP_SOUND_GAP_MS);
    stop();
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("is silent while muted, for another character and after a log out", () => {
    const muted = show({ muted: true });
    muted.change({ working: false });
    wait(STOP_GRACE_MS);
    expect(muted.result.current.off).toBe(true);
    expect(muted.play).not.toHaveBeenCalled();

    const { result, play, change } = show();
    change({ characterId: 91000002, working: false });
    expect(result.current.off).toBe(true);
    change({ working: true });
    change({ characterId: null, working: false });
    wait(STOP_GRACE_MS);
    expect(result.current.off).toBe(false);
    expect(play).not.toHaveBeenCalled();
  });

  it("gives the notice of an ended login until it is dismissed", () => {
    const { result, change } = show({ working: false });
    change({ sessionEnded: true });
    expect(result.current).toMatchObject({ off: false, sessionEnded: true });

    act(() => {
      result.current.dismiss();
    });
    expect(result.current.sessionEnded).toBe(false);
  });
});
