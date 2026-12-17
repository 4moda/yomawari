import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { LogFolder } from "../../application/log-folder.port";
import type { PollTimer } from "../../application/poll-timer.port";
import { readLocalMove } from "../../application/read-local-move.usecase";
import { useLocationApi } from "../providers/location-api.provider";
import { pollTimer } from "./use-own-window.hook";

export const LOCAL_POLL_MS = 2_000;
export const LOCATION_POLL_MS = 5 * 60_000;

export type PlayerLocation =
  | {
      readonly status: "located";
      readonly systemId: number;
      readonly source: "local" | "esi";
      readonly observedAt: number;
    }
  | { readonly status: "scopeMissing" }
  | { readonly status: "unknown" }
  | { readonly status: "sessionEnded" };

const UNKNOWN: PlayerLocation = { status: "unknown" };

interface LocationInputs {
  readonly characterId: number | null;
  readonly sessionStartedAt?: string | undefined;
  readonly folder: LogFolder | null;
  readonly needsPermission?: boolean;
  readonly ready: boolean;
  readonly systems: ReadonlyMap<string, number> | null;
  readonly ownWindow?: Window | null;
  readonly background?: PollTimer | null;
}

export function usePlayerLocation({
  characterId,
  sessionStartedAt,
  folder,
  needsPermission = false,
  ready,
  systems,
  ownWindow = null,
  background = null,
}: LocationInputs) {
  const api = useLocationApi();
  // Invalidate the displayed result during the render that changes its inputs.
  const [identity, setIdentity] = useState({
    api,
    characterId,
    sessionStartedAt,
    folder,
    needsPermission,
    ready,
    systems,
  });
  const matches =
    identity.api === api &&
    identity.characterId === characterId &&
    identity.sessionStartedAt === sessionStartedAt &&
    identity.folder === folder &&
    identity.needsPermission === needsPermission &&
    identity.ready === ready &&
    identity.systems === systems;
  if (!matches)
    setIdentity({ api, characterId, sessionStartedAt, folder, needsPermission, ready, systems });

  const [known, setKnown] = useState<{
    identity: typeof identity;
    location: PlayerLocation;
    permissionDenied: boolean;
  } | null>(null);
  const refreshAction = useRef<(() => void) | null>(null);
  const refresh = useCallback(() => refreshAction.current?.(), []);

  useLayoutEffect(() => {
    if (characterId === null || !ready) return;
    let active = true;
    let terminal = false;
    const isActive = () => active && !terminal;
    let scopeMissing = false;
    let permissionDenied = needsPermission;
    let reading = false;
    let asking = false;
    let esiGeneration = 0;
    let nextEsi = 0;
    let location: PlayerLocation = UNKNOWN;
    const timer = pollTimer(ownWindow, () => void update(), background);
    const learn = (next: PlayerLocation) => {
      location = next;
      setKnown({ identity, location, permissionDenied });
    };
    const askEsi = async (force: boolean) => {
      if (asking || scopeMissing || (!force && Date.now() < nextEsi)) return;
      const generation = esiGeneration;
      asking = true;
      nextEsi = Date.now() + LOCATION_POLL_MS;
      const result = await api.current(characterId).catch(() => null);
      asking = false;
      if (!active) return;
      if (result?.kind === "error" && result.code === "unauthorized") {
        terminal = true;
        timer.cancel();
        learn({ status: "sessionEnded" });
        return;
      }
      if (generation !== esiGeneration) return;
      if (result?.kind === "ok") {
        learn({
          status: "located",
          source: "esi",
          systemId: result.value.systemId,
          observedAt: Date.now(),
        });
      } else if (
        result?.kind === "error" &&
        result.code === "forbidden" &&
        result.reason === "scopeMissing"
      ) {
        scopeMissing = true;
        learn({ status: "scopeMissing" });
      } else {
        learn(UNKNOWN);
      }
    };
    const update = async (force = false) => {
      if (reading || terminal) return;
      timer.cancel();
      const wasDenied = permissionDenied;
      reading = true;
      const result =
        folder !== null && systems !== null
          ? await readLocalMove(folder, characterId, isActive)
          : null;
      reading = false;
      if (!isActive()) return;
      permissionDenied = result === null ? needsPermission : result.status === "permission";
      const systemId = result?.status === "move" ? systems?.get(result.move.system) : undefined;
      if (result?.status === "move" && systemId !== undefined) {
        const observedAt = Date.parse(result.move.timestamp);
        if (location.status !== "located" || location.source !== "local") {
          esiGeneration++;
          nextEsi = 0;
          learn({ status: "located", systemId, source: "local", observedAt });
        } else if (location.systemId !== systemId || location.observedAt !== observedAt) {
          learn({ status: "located", systemId, source: "local", observedAt });
        }
      } else {
        if (location.status === "located" && location.source === "local") {
          learn(scopeMissing ? { status: "scopeMissing" } : UNKNOWN);
        } else if (permissionDenied !== wasDenied) {
          learn(location);
        }
        void askEsi(force);
      }
      if (timer.wanted() && (folder !== null || !scopeMissing)) {
        timer.start(
          folder !== null ? LOCAL_POLL_MS : Math.max(LOCAL_POLL_MS, nextEsi - Date.now()),
        );
      }
    };
    const refreshNow = () => void update(true);
    const onVisibilityChange = () => {
      if (!document.hidden) refreshNow();
      else if (!timer.wanted()) timer.cancel();
      else timer.move();
    };
    const onFocus = () => {
      // A visibility change and focus can describe the same return.
      if (!document.hidden && Date.now() + LOCATION_POLL_MS - nextEsi > 1_000) refreshNow();
    };
    refreshAction.current = refreshNow;
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);
    if (timer.wanted()) void update();
    return () => {
      active = false;
      refreshAction.current = null;
      timer.cancel();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
    };
  }, [api, characterId, folder, identity, needsPermission, ready, systems, ownWindow, background]);

  const current = matches && known?.identity === identity ? known : null;
  return {
    location: current?.location ?? UNKNOWN,
    permissionDenied: current?.permissionDenied ?? needsPermission,
    refresh,
  };
}
