import { useEffect, useState } from "react";
import type { PollTimer } from "../../application/poll-timer.port";
import { useLocationApi } from "../providers/location-api.provider";
import { pollTimer } from "./use-own-window.hook";

/** How often the location is asked for. ESI's answer is about 5 seconds old at most. */
export const LOCATION_POLL_MS = 7_000;
/** The longest wait between two tries while the location cannot be read. */
export const LOCATION_MAX_WAIT_MS = 60_000;

/** `unknown`: logged out, or no answer yet. `sessionEnded`: the server no longer knows the login. */
export type PlayerLocation =
  | { readonly status: "located"; readonly systemId: number }
  | { readonly status: "scopeMissing" }
  | { readonly status: "unknown" }
  | { readonly status: "sessionEnded" };

const UNKNOWN: PlayerLocation = { status: "unknown" };

function same(a: PlayerLocation, b: PlayerLocation): boolean {
  if (a.status === "located") return b.status === "located" && a.systemId === b.systemId;
  return a.status === b.status;
}

/**
 * Where the logged-in character is, asked again every few seconds. Nothing is asked while logged
 * out, or while the tab is hidden with neither `ownWindow` (the feed's window, which counts jumps
 * from here) open nor a `background` timer (alerts). A failure (503, no network) clears the last
 * place and doubles the wait, up to a minute. `scopeMissing` and 401 end the asking: only a new login (which
 * loads the page again) changes them.
 */
export function usePlayerLocation(
  characterId: number | null,
  ownWindow: Window | null = null,
  background: PollTimer | null = null,
): PlayerLocation {
  const api = useLocationApi();
  const [known, setKnown] = useState<{ characterId: number; location: PlayerLocation } | null>(
    null,
  );

  useEffect(() => {
    if (characterId === null) return;
    let ended = false;
    let asking = false;
    let wait = LOCATION_POLL_MS;
    const timer = pollTimer(ownWindow, () => void ask(), background);

    // The same object while nothing changed, so a poll does not render the page again.
    const learn = (location: PlayerLocation) => {
      setKnown((last) =>
        last?.characterId === characterId && same(last.location, location)
          ? last
          : { characterId, location },
      );
    };
    const ask = async () => {
      timer.cancel();
      asking = true;
      const result = await api.current(characterId).catch(() => null);
      asking = false;
      if (ended) return;
      if (result?.kind === "ok") {
        wait = LOCATION_POLL_MS;
        learn({ status: "located", systemId: result.value.systemId });
      } else if (result?.kind === "error" && result.code === "unauthorized") {
        learn({ status: "sessionEnded" });
        ended = true;
      } else if (
        result?.kind === "error" &&
        result.code === "forbidden" &&
        result.reason === "scopeMissing"
      ) {
        learn({ status: "scopeMissing" });
        ended = true;
      } else {
        learn(UNKNOWN);
        wait = Math.min(wait * 2, LOCATION_MAX_WAIT_MS);
      }
      if (!ended && timer.wanted()) timer.start(wait);
    };
    const onVisibilityChange = () => {
      if (!timer.wanted()) timer.cancel();
      else if (timer.pending()) timer.move();
      else if (!ended && !asking) void ask();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (timer.wanted()) void ask();
    return () => {
      ended = true;
      timer.cancel();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [api, characterId, ownWindow, background]);

  return known !== null && known.characterId === characterId ? known.location : UNKNOWN;
}
