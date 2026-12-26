import { useCallback, useEffect, useRef, useState } from "react";
import { useGameClientApi } from "../providers/game-client-api.provider";

export const ONLINE_POLL_MS = 5 * 60_000;
/**
 * ESI's own cache time: an answer younger than this is not asked for again. Until there is a
 * first answer, a failed question is asked again after it.
 */
export const ONLINE_FRESH_MS = 60_000;

export interface OnlineState {
  /** The last answer; null when it could not be told. */
  readonly online: boolean | null;
  /** The last answer that could be told; null when there was none yet. */
  readonly confirmed: boolean | null;
  /** When `confirmed` was asked for, or the first question while there is no answer. */
  readonly confirmedAt: number;
}

interface Options {
  /** Keeps asking, to leave out who is not in the game. Off: only `refresh` asks. */
  readonly watch: boolean;
  /** Goes on while the page is hidden, for the alerts. */
  readonly whileHidden: boolean;
}

const isRefused = (code: string) => code === "forbidden" || code === "unauthorized";

/** Who of the characters is in the game. */
export function useOnline(
  characterIds: readonly number[],
  { watch, whileHidden }: Options,
): { readonly online: ReadonlyMap<number, OnlineState>; readonly refresh: () => void } {
  const api = useGameClientApi();
  const [online, setOnline] = useState<ReadonlyMap<number, OnlineState>>(new Map());
  const askedAt = useRef(new Map<number, number>());
  const confirmed = useRef(new Set<number>());
  const key = characterIds.join();

  const ask = useCallback(
    (olderThan: number) => {
      for (const id of key === "" ? [] : key.split(",").map(Number)) {
        const now = Date.now();
        if (now - (askedAt.current.get(id) ?? -Infinity) < olderThan) continue;
        askedAt.current.set(id, now);
        void api.online(id).then((result) => {
          const answer = result.kind === "ok" ? result.value.online : null;
          if (answer !== null) confirmed.current.add(id);
          // Not without the permission, which only a new login gives.
          else if (
            !confirmed.current.has(id) &&
            !(result.kind === "error" && isRefused(result.code))
          )
            askedAt.current.set(id, now - ONLINE_POLL_MS + ONLINE_FRESH_MS);
          setOnline((known) => {
            const before = known.get(id);
            const state =
              answer === null && before !== undefined
                ? { ...before, online: null }
                : { online: answer, confirmed: answer, confirmedAt: now };
            return new Map(known).set(id, state);
          });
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
