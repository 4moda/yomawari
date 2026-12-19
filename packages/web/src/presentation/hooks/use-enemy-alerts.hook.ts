import { useCallback, useEffect, useRef, useState } from "react";
import type { AlertSound, AlertStrength } from "../../application/alert-sound.port";
import {
  type AlertMemory,
  type AlertNews,
  type IntelObservation,
  CLOSE_JUMPS,
  newAlerts,
  NO_MEMORY,
} from "../../domain/enemy-alert.service";
import type { Reports } from "./use-kill-reports.hook";

export interface EnemyAlert extends AlertNews {
  /** A new one for each alert that sounds, the same while only its content changes. */
  readonly id: number;
}

interface State {
  readonly characterId: number | null;
  readonly since: number;
  readonly sessionStartedAt: string | undefined;
  readonly locationSource?: Options["locationSource"];
  readonly liveKillLinks: Reports["liveKillLinks"];
  readonly reports: Reports["reports"] | null;
  readonly observedIntel?: Options["observedIntel"];
  readonly memory: AlertMemory;
  /** The newest first, one for each system. */
  readonly alerts: readonly EnemyAlert[];
  readonly lastId: number;
  /** The sound to play; a new object for each time. */
  readonly sound: { readonly strength: AlertStrength } | null;
}

const start = (characterId: number | null, since: number, sessionStartedAt?: string): State => ({
  characterId,
  since,
  sessionStartedAt,
  liveKillLinks: undefined,
  reports: null,
  memory: NO_MEMORY,
  alerts: [],
  lastId: 0,
  sound: null,
});

interface Options {
  readonly locationSource?: "local" | "esi" | "unavailable";
  readonly sessionStartedAt?: string | undefined;
  readonly observedIntel?: readonly IntelObservation[] | undefined;
  readonly characterId: number | null;
  /** Jumps from where the character is; null while that is not known. */
  readonly distances: ReadonlyMap<number, number> | null;
  readonly maxJumps: number;
}

/**
 * The alerts of the enemies newly reported within `maxJumps` of the character, sounded through
 * `sound` (null while muted).
 */
export function useEnemyAlerts(
  { reports, now, minutes, liveKillLinks }: Reports,
  { characterId, distances, maxJumps, sessionStartedAt, locationSource, observedIntel }: Options,
  sound: AlertSound | null,
) {
  // What was seen before the page was opened is no news, however late it arrives.
  const [since] = useState(Date.now);
  const [state, setState] = useState(() => start(characterId, since, sessionStartedAt));

  // Set while rendering, not in an effect (react.dev: "You might not need an effect").
  if (
    state.characterId !== characterId ||
    state.sessionStartedAt !== sessionStartedAt ||
    state.locationSource !== locationSource
  ) {
    const initial = start(
      characterId,
      locationSource === undefined ? since : Math.max(now, state.since),
      sessionStartedAt,
    );
    if (locationSource === undefined) {
      setState(initial);
    } else {
      // Mark the reports already on screen as seen before enabling alerts at the new location.
      const { memory } = newAlerts(NO_MEMORY, reports, {
        since,
        now,
        distances: null,
        maxJumps,
        ...(observedIntel === undefined ? {} : { observedIntel }),
        ...(liveKillLinks === undefined ? {} : { liveKillLinks }),
      });
      setState({ ...initial, locationSource, reports, liveKillLinks, observedIntel, memory });
    }
  } else if (
    characterId !== null &&
    (state.reports !== reports ||
      state.liveKillLinks !== liveKillLinks ||
      state.observedIntel !== observedIntel)
  ) {
    const { memory, news } = newAlerts(state.memory, reports, {
      since: state.since,
      now,
      distances: locationSource === "esi" || locationSource === "unavailable" ? null : distances,
      maxJumps,
      ...(observedIntel === undefined ? {} : { observedIntel }),
      ...(liveKillLinks === undefined ? {} : { liveKillLinks, killCutoff: now - minutes * 60_000 }),
    });
    // Old ones go with their reports.
    let alerts = state.alerts.filter(({ at }) => now - at < minutes * 60_000);
    let { lastId } = state;
    for (const item of news) {
      const old = alerts.find(({ systemId }) => systemId === item.systemId);
      if (item.sounds) {
        lastId += 1;
        alerts = [{ ...item, id: lastId }, ...alerts.filter((alert) => alert !== old)];
      } else if (old) {
        alerts = alerts.map((alert) => (alert === old ? { ...item, id: old.id } : alert));
      }
    }
    const sounding = news.filter(({ sounds }) => sounds);
    // One sound for all that came at once: the most urgent.
    const close = sounding.some(
      ({ systemId }) => (distances?.get(systemId) ?? Infinity) <= CLOSE_JUMPS,
    );
    setState({
      characterId,
      since: state.since,
      sessionStartedAt,
      ...(locationSource === undefined ? {} : { locationSource }),
      liveKillLinks,
      reports,
      observedIntel,
      memory,
      alerts,
      lastId,
      sound: sounding.length === 0 ? state.sound : { strength: close ? "close" : "near" },
    });
  }

  // Each sound once: muting and unmuting must not play the last one again.
  const played = useRef<State["sound"]>(null);
  useEffect(() => {
    if (state.sound === null || state.sound === played.current) return;
    played.current = state.sound;
    sound?.play(state.sound.strength);
  }, [state.sound, sound]);

  const dismiss = useCallback((id: number) => {
    setState((last) => ({ ...last, alerts: last.alerts.filter((alert) => alert.id !== id) }));
  }, []);

  return { alerts: state.alerts, dismiss };
}
