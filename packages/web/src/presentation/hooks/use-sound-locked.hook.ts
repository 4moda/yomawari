import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { AlertSound } from "../../application/alert-sound.port";

/**
 * Whether a wanted alert sound cannot be heard yet: browsers play none before a gesture. Any click
 * or key press on the page unlocks it.
 *
 * On `click`, not `pointerdown`: unlocking takes the "Sound off" button away, and gone in the
 * middle of a press on it, the click would land on whatever was under it.
 */
export function useSoundLocked(
  sound: Pick<AlertSound, "ready" | "unlock" | "subscribe">,
  wanted: boolean,
): boolean {
  const subscribe = useCallback((changed: () => void) => sound.subscribe(changed), [sound]);
  const ready = useSyncExternalStore(subscribe, () => sound.ready());
  const locked = wanted && !ready;

  useEffect(() => {
    if (!locked) return;
    const unlock = () => {
      sound.unlock();
    };
    window.addEventListener("click", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      window.removeEventListener("click", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, [locked, sound]);

  return locked;
}
