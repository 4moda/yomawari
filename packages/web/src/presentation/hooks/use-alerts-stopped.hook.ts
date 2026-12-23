import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertSound } from "../../application/alert-sound.port";

/**
 * The notice that the login ended, so that no enemy alert can come: with one sound through `sound`
 * (null while muted), and `shown` until `dismiss`.
 */
export function useAlertsStopped(sessionEnded: boolean, sound: Pick<AlertSound, "play"> | null) {
  const [dismissed, setDismissed] = useState(false);
  const sounded = useRef(false);
  useEffect(() => {
    if (sessionEnded && !sounded.current) sound?.play("stopped");
    sounded.current = sessionEnded;
  }, [sessionEnded, sound]);

  const dismiss = useCallback(() => {
    setDismissed(true);
  }, []);

  return { shown: sessionEnded && !dismissed, dismiss };
}
