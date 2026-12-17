import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAlertsStopped } from "./use-alerts-stopped.hook";
import type { PlayerLocation } from "./use-player-location.hook";

const located: PlayerLocation = {
  status: "located",
  source: "esi",
  observedAt: 0,
  systemId: 30000142,
};
const ended: PlayerLocation = { status: "sessionEnded" };
const denied: PlayerLocation = { status: "scopeMissing" };

function show(player: PlayerLocation, loggingOut = false) {
  const play = vi.fn();
  const sound = { ready: () => true, unlock: vi.fn(), subscribe: () => () => undefined, play };
  const first: { player: PlayerLocation; muted?: boolean } = { player };
  const hook = renderHook(
    (props: typeof first) =>
      useAlertsStopped(
        { characterId: 91000001, player: props.player, loggingOut },
        props.muted === true ? null : sound,
      ),
    { initialProps: first },
  );
  return { ...hook, play };
}

describe("useAlertsStopped", () => {
  it("says that the session ended, with one sound", () => {
    const { result, rerender, play } = show(located);
    expect(result.current.reason).toBeNull();

    rerender({ player: ended });
    rerender({ player: ended, muted: true });
    rerender({ player: ended });

    expect(result.current.reason).toBe("sessionEnded");
    expect(play).toHaveBeenCalledExactlyOnceWith("stopped");
  });

  it("says that the location is no longer allowed, only where it was read before", () => {
    const fromTheStart = show(denied);
    expect(fromTheStart.result.current.reason).toBeNull();
    expect(fromTheStart.play).not.toHaveBeenCalled();

    const later = show(located);
    later.rerender({ player: denied });
    expect(later.result.current.reason).toBe("locationDenied");
    expect(later.play).toHaveBeenCalledOnce();
  });

  it("says nothing during a log out from the page", () => {
    const { result, play } = show(ended, true);

    expect(result.current.reason).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  it("stays quiet once dismissed", () => {
    const { result, rerender } = show(ended);

    act(() => {
      result.current.dismiss();
    });
    rerender({ player: ended });

    expect(result.current.reason).toBeNull();
  });
});
