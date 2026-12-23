import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AlertSound } from "../../application/alert-sound.port";
import type { PollTimer } from "../../application/poll-timer.port";
import { AlertsProvider, useAlertTools } from "./alerts.provider";

const timer: PollTimer = { start: () => () => undefined };
const sound: AlertSound = {
  ready: () => false,
  unlock: () => undefined,
  subscribe: () => () => undefined,
  play: () => undefined,
  volume: () => 50,
  setVolume: () => undefined,
  tryOut: () => undefined,
};

describe("AlertsProvider", () => {
  it("gives the timer and the sound to the components below it", () => {
    const { result } = renderHook(() => useAlertTools(), {
      wrapper: ({ children }) => (
        <AlertsProvider timer={timer} sound={sound}>
          {children}
        </AlertsProvider>
      ),
    });

    expect(result.current).toEqual({ timer, sound });
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useAlertTools())).toThrow(/AlertsProvider/);
    vi.restoreAllMocks();
  });
});
