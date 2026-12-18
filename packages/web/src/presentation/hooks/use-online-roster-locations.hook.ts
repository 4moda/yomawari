import type { AuthOnlineRosterLocationsResponse } from "@yomawari/shared/auth";
import { useEffect, useState } from "react";
import type { AuthApi } from "../../application/auth-api.port";

const REFRESH_MS = 60_000;
export const ONLINE_ROSTER_MAX_AGE_MS = 75_000;

/** Verified only in the explicit preview. No last-known positions or persistence. */
export function useOnlineRosterLocations(
  api: AuthApi | undefined,
  enabled: boolean,
  createdAt: string,
  expiresAt: string,
) {
  const [markers, setMarkers] = useState<AuthOnlineRosterLocationsResponse["markers"]>([]);
  useEffect(() => {
    if (!enabled || !api?.onlineRosterLocations) {
      let current = true;
      queueMicrotask(() => {
        if (current) setMarkers([]);
      });
      return () => {
        current = false;
      };
    }
    let request: AbortController | undefined;
    let refreshTimer: ReturnType<typeof setTimeout>;
    let expiryTimer: ReturnType<typeof setTimeout>;
    const cancel = () => {
      request?.abort();
      clearTimeout(refreshTimer);
      clearTimeout(expiryTimer);
    };
    const refresh = async () => {
      const attempt = new AbortController();
      request = attempt;
      const started = performance.now();
      const cancelled = () => attempt.signal.aborted;
      const result = await api.onlineRosterLocations?.(attempt.signal).catch(() => null);
      if (cancelled()) return;
      // The same cookie can be replaced elsewhere. Validate the browser binding, not the actor.
      const me =
        result?.kind === "ok"
          ? await api
              .me(AbortSignal.any([attempt.signal, AbortSignal.timeout(10_000)]))
              .catch(() => null)
          : null;
      if (cancelled()) return;
      clearTimeout(expiryTimer);
      const age =
        result?.kind === "ok"
          ? Math.max(performance.now() - started, Date.now() - Date.parse(result.value.observedAt))
          : Number.POSITIVE_INFINITY;
      const remaining = ONLINE_ROSTER_MAX_AGE_MS - age;
      if (
        result?.kind === "ok" &&
        remaining > 0 &&
        me?.kind === "ok" &&
        me.value.onlineRosterLocationsAvailable === true &&
        me.value.session?.createdAt === createdAt &&
        me.value.session.expiresAt === expiresAt &&
        Date.parse(expiresAt) > Date.now()
      ) {
        setMarkers(result.value.markers);
        expiryTimer = setTimeout(() => {
          setMarkers([]);
        }, remaining);
      } else {
        setMarkers([]);
      }
      refreshTimer = setTimeout(() => void refresh(), REFRESH_MS);
    };
    const recheck = () => {
      cancel();
      setMarkers([]);
      if (document.visibilityState !== "hidden") void refresh();
    };
    if (document.visibilityState !== "hidden") void refresh();
    document.addEventListener("visibilitychange", recheck);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [api, createdAt, enabled, expiresAt]);
  return enabled ? markers : [];
}
