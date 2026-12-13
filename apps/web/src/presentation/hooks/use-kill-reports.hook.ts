import {
  RECENT_KILL_WINDOW_MS,
  type RecentKillsResponse,
  type RecentPlayersDto,
} from "@yomawari/shared/activity";
import { startTransition, useEffect, useState } from "react";
import {
  currentReports,
  type Report,
  shareReports,
  type Sighting,
} from "../../domain/report.value";
import { useActivityApi } from "../providers/activity-api.provider";

/** How often the recent kills are asked for. */
export const KILL_REPORTS_POLL_MS = 10_000;
/** The longest wait between two tries while they cannot be read. */
export const KILL_REPORTS_MAX_WAIT_MS = 60_000;
/**
 * How far the server's clock may seem to move from this computer's before the times are moved
 * along. Each answer takes a different while to arrive; followed exactly, every time (and so every
 * report) would look new with each one.
 */
const CLOCK_TOLERANCE_MS = 5_000;

export interface Reports {
  readonly reports: readonly Report[];
  /** The time the ages are counted to, on this computer's clock. */
  readonly now: number;
  /**
   * Whether a system without a report really had none: the last answer was read, reaches back the
   * whole window (the server may be warming up) and left no system out.
   */
  readonly complete: boolean;
  /** Logged in, but the server could not read the contacts: friends may show as enemies. */
  readonly contactsMissing: boolean;
  /** An answer has been read (for this login). */
  readonly loaded: boolean;
  /** The last try failed: what is here is older data, or nothing. */
  readonly failed: boolean;
  /** zKillboard keeps the server off its live feed until this time; null when it does not. */
  readonly blockedUntil: number | null;
  /**
   * While the server is warming up: the time its reports go back to, on this computer's clock.
   * null when they reach back the whole window, or nothing was read yet.
   */
  readonly historyFrom: number | null;
  /** The server left some systems out. */
  readonly truncated: boolean;
  /** Friends are told apart (`personalized` of the answer): not when logged out. */
  readonly personalized: boolean;
}

const NONE: Reports = {
  reports: [],
  now: 0,
  complete: false,
  contactsMissing: false,
  loaded: false,
  failed: false,
  blockedUntil: null,
  historyFrom: null,
  truncated: false,
  personalized: false,
};

/** One side without the viewer's friends; null when nobody is left. */
function toSighting(side: RecentPlayersDto, toLocal: (time: string) => number): Sighting | null {
  const count = side.playerCount - side.friendlyCount;
  // The server lists the others first, so they are all here unless there are more than it lists.
  const pilots = side.pilots
    .filter(({ friendly }) => !friendly)
    .map(({ lastSeenAt, killmailId, ...pilot }) => ({
      ...pilot,
      link: `https://zkillboard.com/kill/${String(killmailId)}/`,
      seenAt: toLocal(lastSeenAt),
    }));
  if (count <= 0 || pilots.length === 0) return null;
  const ships = side.ships
    .map(({ shipTypeId, shipGroupId, shipName, count: all, friendlyCount }) => ({
      shipTypeId,
      shipGroupId,
      shipName,
      count: all - friendlyCount,
    }))
    .filter((ship) => ship.count > 0);
  return {
    at: Math.max(...pilots.map(({ seenAt }) => seenAt)),
    count,
    ships,
    pilots,
  };
}

/**
 * The server's times, moved to this computer's clock by `offset`, so a wrong clock does not matter.
 */
function toReports({ kills }: RecentKillsResponse, offset: number): Report[] {
  const toLocal = (time: string) => Date.parse(time) + offset;
  return kills.map((kill) => ({
    systemId: kill.systemId,
    source: "zkillboard",
    enemies: toSighting(kill.attackers, toLocal),
    losses: toSighting(kill.losses, toLocal),
  }));
}

/** What an answer says about itself. */
function toCoverage(response: RecentKillsResponse, offset: number) {
  const { since, truncated, personalized, observedAt } = response;
  const covered = Date.parse(observedAt) - Date.parse(since);
  return {
    historyFrom: covered >= RECENT_KILL_WINDOW_MS ? null : Date.parse(since) + offset,
    truncated,
    personalized,
  };
}

/**
 * The recent kills as reports, asked again every few seconds while the tab is visible or
 * `ownWindow` (a window showing them) is open, and at once
 * when the login changes (friends are told apart for each character). A failure (503 while the
 * server has no data, no network) keeps what is known, which still ages and goes, and doubles the
 * wait, up to a minute. While there is nothing to show, nothing renders again.
 */
export function useKillReports(
  characterId: number | null,
  ownWindow: Window | null = null,
): Reports {
  const api = useActivityApi();
  // `offset`: this computer's clock minus the server's, as last used.
  const [state, setState] = useState<
    Reports & { characterId: number | null; offset: number | null }
  >({ ...NONE, characterId, offset: null });

  useEffect(() => {
    let ended = false;
    let asking = false;
    let timer: number | undefined;
    let wait = KILL_REPORTS_POLL_MS;
    // A hidden tab's timers are slowed to as little as one a minute: the open window's are not.
    const timers = ownWindow ?? window;
    const wanted = () => ownWindow !== null || !document.hidden;

    const ask = async () => {
      timers.clearTimeout(timer);
      timer = undefined;
      asking = true;
      const result = await api.recentKills().catch(() => null);
      asking = false;
      if (ended) return;
      const now = Date.now();
      wait =
        result?.kind === "ok" ? KILL_REPORTS_POLL_MS : Math.min(wait * 2, KILL_REPORTS_MAX_WAIT_MS);
      // A transition: React draws a new answer in small slices, and input stays responsive.
      startTransition(() => {
        setState((last) => {
          const known = last.characterId === characterId ? last.reports : [];
          let { offset } = last;
          if (result?.kind === "ok") {
            const measured = now - Date.parse(result.value.observedAt);
            if (offset === null || Math.abs(measured - offset) > CLOCK_TOLERANCE_MS)
              offset = measured;
          }
          const answered = result?.kind === "ok" ? toReports(result.value, offset ?? 0) : known;
          const reports = shareReports(known, currentReports(answered, now));
          // A failed try says nothing new about the answer before it.
          const before = last.characterId === characterId ? last : NONE;
          const { historyFrom, truncated, personalized } =
            result?.kind === "ok" ? toCoverage(result.value, offset ?? 0) : before;
          const loaded = result?.kind === "ok" || before.loaded;
          const next = {
            reports,
            now,
            complete: result?.kind === "ok" && historyFrom === null && !truncated,
            // Before the first answer nothing is known, so nothing is missing either.
            contactsMissing: loaded && characterId !== null && !personalized,
            loaded,
            failed: result?.kind !== "ok",
            blockedUntil:
              result?.kind === "error" && result.retryAt !== undefined
                ? Date.parse(result.retryAt) + (offset ?? 0)
                : null,
            historyFrom,
            truncated,
            personalized,
            characterId,
            offset,
          };
          const unchanged =
            reports.length === 0 &&
            last.reports.length === 0 &&
            (Object.keys(next) as (keyof typeof next)[]).every(
              (key) => key === "reports" || key === "now" || next[key] === last[key],
            );
          return unchanged ? last : next;
        });
      });
      if (wanted()) timer = timers.setTimeout(() => void ask(), wait);
    };
    const onVisibilityChange = () => {
      if (!wanted()) {
        timers.clearTimeout(timer);
        timer = undefined;
      } else if (!asking && timer === undefined) {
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

  // Another character's friends are not this one's: show nothing until the next answer.
  return state.characterId === characterId ? state : NONE;
}
