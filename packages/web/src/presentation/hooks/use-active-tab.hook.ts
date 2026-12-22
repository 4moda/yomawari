import { useEffect, useState } from "react";

const LOCK = "yomawari:active-tab";

/**
 * False once another tab of this browser has opened the app. The newest tab takes the browser-wide
 * lock from the older one, so exactly one tab stays active (ADR 0023).
 */
export function useActiveTab(): boolean {
  const [active, setActive] = useState(true);
  useEffect(() => {
    // Absent without https; then every tab stays active.
    const locks = navigator.locks as LockManager | undefined;
    if (locks === undefined) return;
    let ended = false;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    locks
      .request(LOCK, { steal: true }, () => held)
      .catch((error: unknown) => {
        // Rejects with an AbortError when another tab takes the lock.
        if (!ended && error instanceof DOMException && error.name === "AbortError")
          setActive(false);
      });
    return () => {
      ended = true;
      release();
    };
  }, []);
  return active;
}
