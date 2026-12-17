import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertSound } from "../../application/alert-sound.port";
import type { PlayerLocation } from "./use-player-location.hook";

/** `locationDenied`: the location was read before, and now the login no longer allows it. */
export type AlertsStoppedReason = "sessionEnded" | "locationDenied";

interface Options {
  readonly characterId: number | null;
  readonly player: PlayerLocation;
  /** A log out on this page ends the session too, which is no news. */
  readonly loggingOut: boolean;
}

/**
 * Why the enemy alerts stopped working while the page was open; null while they did not, and after
 * `dismiss`. Sounds through `sound` (null while muted) once when they stop.
 */
export function useAlertsStopped(
  { characterId, player, loggingOut }: Options,
  sound: AlertSound | null,
) {
  const [locatedId, setLocatedId] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // Set while rendering, not in an effect (react.dev: "You might not need an effect").
  if (player.status === "located" && characterId !== locatedId) setLocatedId(characterId);

  let reason: AlertsStoppedReason | null = null;
  if (!loggingOut && player.status === "sessionEnded") reason = "sessionEnded";
  else if (player.status === "scopeMissing" && characterId === locatedId) reason = "locationDenied";

  // Once: muting and unmuting must not play it again.
  const played = useRef(false);
  useEffect(() => {
    if (reason === null || played.current) return;
    played.current = true;
    sound?.play("stopped");
  }, [reason, sound]);

  const dismiss = useCallback(() => {
    setDismissed(true);
  }, []);

  return { reason: dismissed ? null : reason, dismiss };
}
