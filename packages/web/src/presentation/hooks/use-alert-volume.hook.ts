import { useCallback, useSyncExternalStore } from "react";
import type { AlertSound } from "../../application/alert-sound.port";

/** The volume of the alert sounds, 1 to 100, wherever it is changed. */
export function useAlertVolume(sound: Pick<AlertSound, "subscribe" | "volume">): number {
  const subscribe = useCallback((changed: () => void) => sound.subscribe(changed), [sound]);
  return useSyncExternalStore(subscribe, () => sound.volume());
}
