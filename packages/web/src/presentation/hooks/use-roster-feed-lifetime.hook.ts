import type { AuthSession } from "@yomawari/shared/auth";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { AuthApi } from "../../application/auth-api.port";

const RECHECK_MS = 30_000;
const MAX_TIMEOUT = 2_147_483_647;

function hasReader(own: Window | null) {
  return (
    document.visibilityState !== "hidden" ||
    (own !== null && !own.closed && own.document.visibilityState === "visible")
  );
}

/** Only the detached roster Feed may use its own visible document. Map/Intel stay opener-bound. */
export function useRosterFeedLifetime(
  api: AuthApi,
  session: AuthSession,
  generation: number,
  own: Window | null,
  close: () => void,
  suspended: boolean,
) {
  const { characterId, createdAt, expiresAt } = session;
  const expected = `${createdAt}:${expiresAt}:${String(characterId)}:${String(generation)}`;
  const expiry = Date.parse(expiresAt);
  const [proof, setProof] = useState<string | null>(null);
  const outlet = useRef<Window | null>(null);
  const mayPublish = useCallback(
    () => !suspended && hasReader(outlet.current) && Date.now() < expiry,
    [expiry, suspended],
  );

  useLayoutEffect(() => {
    outlet.current = own;
    let pending: AbortController | undefined;
    let current = true;
    let alarm: { readonly host: Window; readonly id: number } | undefined;
    const cancelAlarm = () => {
      if (alarm !== undefined) alarm.host.clearTimeout(alarm.id);
      alarm = undefined;
    };
    const stop = () => {
      setProof(null);
      if (own !== null) close();
    };
    function schedule() {
      cancelAlarm();
      const remaining = expiry - Date.now();
      const host = document.visibilityState === "hidden" && own !== null ? own : window;
      alarm = {
        host,
        id: host.setTimeout(verify, Math.min(remaining, own === null ? MAX_TIMEOUT : RECHECK_MS)),
      };
    }
    function verify() {
      pending?.abort();
      cancelAlarm();
      if (!current) return;
      if (suspended) {
        setProof(null);
        return;
      }
      if (!(Date.now() < expiry)) {
        stop();
        return;
      }
      if (!hasReader(own)) {
        // A minimized/hidden popout may be shown again; do not close it or fetch while hidden.
        setProof(null);
        return;
      }
      const request = new AbortController();
      pending = request;
      // Enforce expiry even if the verification response stalls. This alarm is independent
      // of the opener's auth timer, which can be throttled while the little window is visible.
      schedule();
      void api
        .me(AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]))
        .then((result) => {
          if (!current || request.signal.aborted) return;
          if (!hasReader(own)) {
            cancelAlarm();
            setProof(null);
            return;
          }
          const me = result.kind === "ok" ? result.value : null;
          if (
            Date.now() < expiry &&
            me?.loginAvailable === true &&
            me.rosterAvailable === true &&
            me.staticUniverseMapAvailable === true &&
            me.onlineRosterLocationsAvailable === true &&
            me.latestSnapshotAvailable === true &&
            me.selectionGeneration === generation &&
            me.session?.characterId === characterId &&
            me.session.createdAt === createdAt &&
            me.session.expiresAt === expiresAt
          ) {
            setProof(expected);
          } else {
            cancelAlarm();
            stop();
          }
        })
        .catch(() => {
          if (current && !request.signal.aborted) {
            cancelAlarm();
            stop();
          }
        });
    }

    // Do not issue an extra request for React's StrictMode mount probe.
    queueMicrotask(verify);
    document.addEventListener("visibilitychange", verify);
    own?.document.addEventListener("visibilitychange", verify);
    own?.addEventListener("focus", verify);
    return () => {
      current = false;
      pending?.abort();
      cancelAlarm();
      document.removeEventListener("visibilitychange", verify);
      own?.document.removeEventListener("visibilitychange", verify);
      own?.removeEventListener("focus", verify);
    };
  }, [api, characterId, close, createdAt, expected, expiresAt, expiry, generation, own, suspended]);

  return { verified: !suspended && proof === expected, mayPublish };
}
