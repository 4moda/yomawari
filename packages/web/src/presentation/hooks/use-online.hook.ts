import { useCallback, useEffect, useRef, useState } from "react";
import { useGameClientApi } from "../providers/game-client-api.provider";

export const ONLINE_POLL_MS = 5 * 60_000;
/** ESI's own cache time: an answer younger than this is not asked for again. */
export const ONLINE_FRESH_MS = 60_000;

export interface OnlineState {
  /** Null when it cannot be told. */
  readonly online: boolean | null;
  readonly askedAt: number;
}

interface Options {
  /** Keeps asking, to leave out who is not in the game. Off: only `refresh` asks. */
  readonly watch: boolean;
  /** Goes on while the page is hidden, for the alerts. */
  readonly whileHidden: boolean;
}

/** Who of the characters is in the game. */
export function useOnline(
  characterIds: readonly number[],
  { watch, whileHidden }: Options,
): { readonly online: ReadonlyMap<number, OnlineState>; readonly refresh: () => void } {
  const api = useGameClientApi();
  const [online, setOnline] = useState<ReadonlyMap<number, OnlineState>>(new Map());
  const askedAt = useRef(new Map<number, number>());
  const key = characterIds.join();

  const ask = useCallback(
    (olderThan: number) => {
      for (const id of key === "" ? [] : key.split(",").map(Number)) {
        const now = Date.now();
        if (now - (askedAt.current.get(id) ?? -Infinity) < olderThan) continue;
        askedAt.current.set(id, now);
        void api.online(id).then((result) => {
          const state = { online: result.kind === "ok" ? result.value.online : null, askedAt: now };
          setOnline((known) => new Map(known).set(id, state));
        });
      }
    },
    [api, key],
  );
  const refresh = useCallback(() => {
    ask(ONLINE_FRESH_MS);
  }, [ask]);

  useEffect(() => {
    if (!watch) return;
    const poll = () => {
      if (!document.hidden || whileHidden) ask(ONLINE_POLL_MS);
    };
    poll();
    // More often than it asks, as a hidden page's timers are late.
    const timer = setInterval(poll, ONLINE_FRESH_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [ask, watch, whileHidden]);

  return { online, refresh };
}
