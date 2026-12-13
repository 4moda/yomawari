import type { PlayerLocationResponse } from "@yomawari/shared/location";
import { useEffect, useState } from "react";
import { useLocationApi } from "../providers/location-api.provider";

/** How often the location is asked for. ESI's answer is about 5 seconds old at most. */
export const LOCATION_POLL_MS = 7_000;
/** The longest wait between two tries while the location cannot be read. */
export const LOCATION_MAX_WAIT_MS = 60_000;

/** `unknown`: logged out, or no answer yet. */
export type PlayerLocation = PlayerLocationResponse | { readonly status: "unknown" };

const UNKNOWN: PlayerLocation = { status: "unknown" };

function same(a: PlayerLocation, b: PlayerLocation): boolean {
  if (a.status === "located") return b.status === "located" && a.systemId === b.systemId;
  return a.status === b.status;
}

/**
 * Where the logged-in character is, asked again every few seconds. Nothing is asked while logged
 * out, or while the tab is hidden and `ownWindow` (the feed's window, which counts jumps from
 * here) is not open. A failure (503, no network) keeps the last known place and
 * doubles the wait, up to a minute. `scopeMissing` and 401 end the asking: only a new login (which
 * loads the page again) changes them.
 */
export function usePlayerLocation(
  characterId: number | null,
  ownWindow: Window | null = null,
): PlayerLocation {
  const api = useLocationApi();
  const [known, setKnown] = useState<{ characterId: number; location: PlayerLocation } | null>(
    null,
  );

  useEffect(() => {
    if (characterId === null) return;
    let ended = false;
    let asking = false;
    let timer: number | undefined;
    let wait = LOCATION_POLL_MS;
    // As in use-kill-reports: the open window's timers are not slowed like a hidden tab's.
    const timers = ownWindow ?? window;
    const wanted = () => ownWindow !== null || !document.hidden;

    // The same object while nothing changed, so a poll does not render the page again.
    const learn = (location: PlayerLocation) => {
      setKnown((last) =>
        last?.characterId === characterId && same(last.location, location)
          ? last
          : { characterId, location },
      );
    };
    const ask = async () => {
      timers.clearTimeout(timer);
      timer = undefined;
      asking = true;
      const result = await api.current().catch(() => null);
      asking = false;
      if (ended) return;
      if (result?.kind === "ok") {
        wait = LOCATION_POLL_MS;
        learn(result.value);
        ended = result.value.status === "scopeMissing";
      } else if (result?.kind === "error" && result.code === "unauthorized") {
        learn(UNKNOWN);
        ended = true;
      } else {
        wait = Math.min(wait * 2, LOCATION_MAX_WAIT_MS);
      }
      if (!ended && wanted()) timer = timers.setTimeout(() => void ask(), wait);
    };
    const onVisibilityChange = () => {
      if (!wanted()) {
        timers.clearTimeout(timer);
        timer = undefined;
      } else if (!ended && !asking && timer === undefined) {
        void ask();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (wanted()) void ask();
    return () => {
      ended = true;
      timers.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [api, characterId, ownWindow]);

  return known !== null && known.characterId === characterId ? known.location : UNKNOWN;
}
