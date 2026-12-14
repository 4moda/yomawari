import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { AlertSound } from "../../application/alert-sound.port";

/**
 * Whether a wanted alert sound cannot be heard yet: browsers play none before a gesture. Any click
 * or key press on the page unlocks it.
 */
export function useSoundLocked(sound: AlertSound, wanted: boolean): boolean {
  const subscribe = useCallback((changed: () => void) => sound.subscribe(changed), [sound]);
  const ready = useSyncExternalStore(subscribe, () => sound.ready());
  const locked = wanted && !ready;

  useEffect(() => {
    if (!locked) return;
    const unlock = () => {
      sound.unlock();
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, [locked, sound]);

  return locked;
}
