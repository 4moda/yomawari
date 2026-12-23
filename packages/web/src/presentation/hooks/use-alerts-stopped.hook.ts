import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertSound } from "../../application/alert-sound.port";
import type { PollTimer } from "../../application/poll-timer.port";
import { pollTimer } from "./use-own-window.hook";

/** Alerts that come back within this time did not stop: a log can fail to read for a moment. */
export const STOP_GRACE_MS = 10_000;
/** After the sound, another stop is not sounded for this long. */
export const STOP_SOUND_GAP_MS = 5 * 60_000;

interface Options {
  /** Null while logged out or logging out, which is no news. */
  readonly characterId: number | null;
  /** The character's system is known well enough to alert. */
  readonly working: boolean;
  readonly sessionEnded: boolean;
  /** Keeps time while the tab is hidden; null while nothing is to be heard. */
  readonly background: PollTimer | null;
}

/**
 * Whether the enemy alerts are `off`: at once if they never worked for this character, and after
 * the grace, with one sound through `sound` (null while muted), when they stop. `sessionEnded` is
 * the notice of an ended login, until `dismiss`.
 */
export function useAlertsStopped(
  { characterId, working, sessionEnded, background }: Options,
  sound: AlertSound | null,
) {
  // The character whose alerts worked and have not stopped for good.
  const [workingId, setWorkingId] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // Set while rendering, not in an effect (react.dev: "You might not need an effect").
  if (working && workingId !== characterId) setWorkingId(characterId);
  else if (workingId !== null && workingId !== characterId) setWorkingId(null);
  const stopping = !working && workingId !== null;

  const soundedAt = useRef(-Infinity);
  useEffect(() => {
    if (!stopping) return;
    const timer = pollTimer(
      null,
      () => {
        setWorkingId(null);
        if (sound === null || Date.now() - soundedAt.current < STOP_SOUND_GAP_MS) return;
        soundedAt.current = Date.now();
        sound.play("stopped");
      },
      background,
    );
    timer.start(STOP_GRACE_MS);
    return timer.cancel;
  }, [stopping, background, sound]);

  const dismiss = useCallback(() => {
    setDismissed(true);
  }, []);

  return {
    off: characterId !== null && !working && !stopping && !sessionEnded,
    sessionEnded: characterId !== null && sessionEnded && !dismissed,
    dismiss,
  };
}
