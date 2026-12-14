import type {
  KillRecordDto,
  RecentKillsResponse,
  RecentPlayersDto,
} from "@yomawari/shared/activity";
import { REPORT_MINUTES_DEFAULT, type ReportMinutes } from "@yomawari/shared/settings";
import { startTransition, useEffect, useMemo, useState } from "react";
import {
  currentReports,
  type KillRecord,
  type Report,
  shareKillRecords,
  shareReports,
  type Sighting,
} from "../../domain/report.value";
import type { PollTimer } from "../../application/poll-timer.port";
import { useActivityApi } from "../providers/activity-api.provider";
import { pollTimer } from "./use-own-window.hook";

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
  /** How long a report stays, in minutes: what the answers were asked for. */
  readonly minutes: ReportMinutes;
  readonly reports: readonly Report[];
  /** The window's kills one by one, the newest first. */
  readonly records: readonly KillRecord[];
  /** The server left older kills out of `records`. */
  readonly recordsTruncated: boolean;
  /** The time the ages are counted to, on this computer's clock. */
  readonly now: number;
  /**
   * Whether a system without a report really had none: the last answer was read, reaches back the
   * whole window, `minutes` (the server may be warming up) and left no system out.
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
  /** With intel merged in (`useMapReports`): its last try failed. */
  readonly intelFailed?: boolean;
  /** With intel merged in: its first answer is still to come. */
  readonly intelPending?: boolean;
}

const NONE: Reports = {
  minutes: REPORT_MINUTES_DEFAULT,
  reports: [],
  records: [],
  recordsTruncated: false,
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

function toRecord(record: KillRecordDto, toLocal: (time: string) => number): KillRecord {
  const { killmailId, systemId, victim, attackers, pod } = record;
  // As new as the last loss: the pod's, if that went too.
  const at = toLocal(pod?.occurredAt ?? record.occurredAt);
  const link = `https://zkillboard.com/kill/${String(killmailId)}/`;
  return {
    killmailId,
    systemId,
    at,
    victim: { ...victim, link, seenAt: at },
    pod,
    attackers: {
      at,
      count: attackers.playerCount,
      friendlyCount: attackers.friendlyCount,
      ships: attackers.ships,
      pilots: attackers.pilots.map((pilot) => ({ ...pilot, link, seenAt: at })),
    },
  };
}

/**
 * The server's times, moved to this computer's clock by `offset`, so a wrong clock does not matter.
 */
function toReports({ kills }: RecentKillsResponse, offset: number): Report[] {
  const toLocal = (time: string) => Date.parse(time) + offset;
  return kills.map((kill) => ({
    systemId: kill.systemId,
    enemies: toSighting(kill.attackers, toLocal),
    losses: toSighting(kill.losses, toLocal),
  }));
}

function toRecords({ records }: RecentKillsResponse, offset: number): KillRecord[] {
  return records.map((record) => toRecord(record, (time) => Date.parse(time) + offset));
}

/** What an answer says about itself. */
function toCoverage(response: RecentKillsResponse, offset: number, minutes: ReportMinutes) {
  const { since, truncated, recordsTruncated, personalized, observedAt } = response;
  const covered = Date.parse(observedAt) - Date.parse(since);
  return {
    historyFrom: covered >= minutes * 60_000 ? null : Date.parse(since) + offset,
    truncated,
    recordsTruncated,
    personalized,
  };
}

/**
 * The recent kills of the last `minutes` as reports, asked again every few seconds while the tab is
 * visible, `ownWindow` (a window showing them) is open or there is a `background` timer (alerts),
 * and at once
 * when the login changes (friends are told apart for each character). A failure (503 while the
 * server has no data, no network) keeps what is known, which still ages and goes, and doubles the
 * wait, up to a minute. While there is nothing to show, nothing renders again.
 */
export function useKillReports(
  characterId: number | null,
  ownWindow: Window | null = null,
  minutes: ReportMinutes = REPORT_MINUTES_DEFAULT,
  background: PollTimer | null = null,
): Reports {
  const api = useActivityApi();
  // `offset`: this computer's clock minus the server's, as last used.
  const [state, setState] = useState<
    Reports & { characterId: number | null; offset: number | null }
  >({ ...NONE, minutes, characterId, offset: null });
  // The same object over renders: the feed goes by it to tell what is new.
  const none = useMemo(() => ({ ...NONE, minutes }), [minutes]);

  useEffect(() => {
    let ended = false;
    let asking = false;
    let wait = KILL_REPORTS_POLL_MS;
    const timer = pollTimer(ownWindow, () => void ask(), background);

    const ask = async () => {
      timer.cancel();
      asking = true;
      const result = await api.recentKills(minutes).catch(() => null);
      asking = false;
      if (ended) return;
      const now = Date.now();
      wait =
        result?.kind === "ok" ? KILL_REPORTS_POLL_MS : Math.min(wait * 2, KILL_REPORTS_MAX_WAIT_MS);
      // A transition: React draws a new answer in small slices, and input stays responsive.
      startTransition(() => {
        setState((last) => {
          // An answer for another login or window says nothing about this one.
          const same = last.characterId === characterId && last.minutes === minutes;
          const known = same ? last.reports : [];
          let { offset } = last;
          if (result?.kind === "ok") {
            const measured = now - Date.parse(result.value.observedAt);
            if (offset === null || Math.abs(measured - offset) > CLOCK_TOLERANCE_MS)
              offset = measured;
          }
          const answered = result?.kind === "ok" ? toReports(result.value, offset ?? 0) : known;
          const reports = shareReports(known, currentReports(answered, now, minutes));
          const knownRecords = same ? last.records : [];
          const answeredRecords =
            result?.kind === "ok" ? toRecords(result.value, offset ?? 0) : knownRecords;
          const records = shareKillRecords(
            knownRecords,
            answeredRecords.filter(({ at }) => now - at < minutes * 60_000),
          );
          // A failed try says nothing new about the answer before it.
          const before = same ? last : NONE;
          const { historyFrom, truncated, recordsTruncated, personalized } =
            result?.kind === "ok" ? toCoverage(result.value, offset ?? 0, minutes) : before;
          const loaded = result?.kind === "ok" || before.loaded;
          const next = {
            minutes,
            reports,
            records,
            recordsTruncated,
            now,
            complete:
              result?.kind === "ok" && historyFrom === null && !truncated && !recordsTruncated,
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
            records.length === 0 &&
            last.records.length === 0 &&
            (Object.keys(next) as (keyof typeof next)[]).every(
              (key) => ["reports", "records", "now"].includes(key) || next[key] === last[key],
            );
          return unchanged ? last : next;
        });
      });
      if (timer.wanted()) timer.start(wait);
    };
    const onVisibilityChange = () => {
      if (!timer.wanted()) timer.cancel();
      else if (timer.pending()) timer.move();
      else if (!asking) void ask();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (timer.wanted()) void ask();
    return () => {
      ended = true;
      timer.cancel();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [api, characterId, ownWindow, minutes, background]);

  // Another character's friends are not this one's, and one window's answer does not cover another:
  // show nothing until the next answer.
  return state.characterId === characterId && state.minutes === minutes ? state : none;
}
