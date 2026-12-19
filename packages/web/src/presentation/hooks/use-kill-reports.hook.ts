import type { RecentPlayersDto } from "@yomawari/shared/activity";
import { REPORT_MINUTES_DEFAULT, type ReportMinutes } from "@yomawari/shared/settings";
import { useEffect, useMemo, useState } from "react";
import {
  currentReports,
  type KillRecord,
  type Report,
  shareKillRecords,
  shareReports,
  type Sighting,
} from "../../domain/report.value";
import type {
  BrowserKillRecord,
  BrowserRecentKills,
  KillReportSession,
  KillReportUpdate,
} from "../../application/activity-api.port";
import { useActivityApi } from "../providers/activity-api.provider";
import type {
  IntelHullEstimator,
  IntelHullTarget,
} from "../../application/intel-hull-evidence.usecase";
// Intel still reads on its existing schedule.
export const KILL_REPORTS_POLL_MS = 10_000;
export const KILL_REPORTS_MAX_WAIT_MS = 60_000;
const AGE_INTERVAL_MS = 10_000;

export interface Reports {
  readonly systemKills?: KillReportUpdate["systemKills"];
  readonly estimateIntelHull?: IntelHullEstimator;
  readonly liveKillLinks?: ReadonlySet<string>;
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
  liveKillLinks: new Set(),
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

function toRecord(record: BrowserKillRecord, toLocal: (time: string) => number): KillRecord {
  const { killmailId, systemId, victim, attackers, pod } = record;
  // As new as the last loss: the pod's, if that went too.
  const lastLoss = pod?.occurredAt ?? record.occurredAt;
  const at = toLocal(lastLoss);
  const link = `https://zkillboard.com/kill/${String(killmailId)}/`;
  return {
    killmailId,
    systemId,
    at,
    lossAtUtc: Date.parse(lastLoss),
    victim: { ...victim, link, seenAt: at },
    pod,
    ...(record.attackerIdentity === undefined ? {} : { attackerIdentity: record.attackerIdentity }),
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
function toReports({ kills }: BrowserRecentKills, offset: number): Report[] {
  const toLocal = (time: string) => Date.parse(time) + offset;
  return kills.map((kill) => ({
    systemId: kill.systemId,
    enemies: toSighting(kill.attackers, toLocal),
    losses: toSighting(kill.losses, toLocal),
  }));
}

function toRecords({ records }: BrowserRecentKills, offset: number): KillRecord[] {
  return records.map((record) => toRecord(record, (time) => Date.parse(time) + offset));
}

/** What an answer says about itself. */
function toCoverage(response: BrowserRecentKills, offset: number, minutes: ReportMinutes) {
  const { since, truncated, recordsTruncated, personalized, observedAt } = response;
  const covered = Date.parse(observedAt) - Date.parse(since);
  return {
    historyFrom: covered >= minutes * 60_000 ? null : Date.parse(since) + offset,
    truncated,
    recordsTruncated,
    personalized,
  };
}

/** The subscription follows the login. Its projection follows display settings and local time. */
export function useKillReports(
  session: KillReportSession | null,
  minutes: ReportMinutes = REPORT_MINUTES_DEFAULT,
  sessionRevision?: string | null,
): Reports {
  const api = useActivityApi();
  const characterId = session?.characterId;
  const createdAt = session?.createdAt;
  const login = useMemo(
    () =>
      characterId === undefined || createdAt === undefined ? null : { characterId, createdAt },
    [characterId, createdAt],
  );
  const [state, setState] = useState<{
    login: KillReportSession;
    revision: string | null | undefined;
    now: number;
    update: KillReportUpdate;
    lastReadable: KillReportUpdate["read"];
    liveKillLinks: ReadonlySet<string>;
  } | null>(null);
  const none = useMemo(() => ({ ...NONE, minutes, failed: login === null }), [login, minutes]);

  useEffect(() => {
    if (login === null) return;
    let ended = false;
    const timer = setInterval(() => {
      const now = Date.now();
      setState((last) =>
        last?.login === login && last.revision === sessionRevision && last.update.read !== null
          ? { ...last, now }
          : last,
      );
    }, AGE_INTERVAL_MS);
    const stop = api.subscribeKillReports(login, (update) => {
      if (ended) return;
      if (update.status === "unauthenticated") clearInterval(timer);
      const now = Date.now();
      setState((last) => {
        const previous =
          last?.login === login &&
          last.revision === sessionRevision &&
          update.status !== "unauthenticated"
            ? last
            : null;
        const links = new Set(previous?.liveKillLinks);
        const blocked =
          update.blockedUntil !== null && Date.parse(update.blockedUntil) + update.offset > now;
        for (const id of update.liveKillIds) {
          links.add("https://zkillboard.com/kill/" + String(id) + "/");
        }
        return {
          login,
          revision: sessionRevision,
          now,
          update,
          lastReadable: blocked ? (previous?.lastReadable ?? null) : update.read,
          liveKillLinks: new Set([...links].slice(-2048)),
        };
      });
    });
    return () => {
      ended = true;
      clearInterval(timer);
      stop();
    };
  }, [api, login, sessionRevision]);

  const projected = useMemo(() => {
    if (state === null || state.login !== login || state.revision !== sessionRevision) return none;
    const { now, update, liveKillLinks } = state;
    const { offset, status, incomplete } = update;
    const blocked = update.blockedUntil === null ? null : Date.parse(update.blockedUntil) + offset;
    const blockedUntil = blocked !== null && blocked > now ? blocked : null;
    const failed =
      blockedUntil !== null ||
      status === "disconnected" ||
      status === "unavailable" ||
      status === "unauthenticated";
    const read = blockedUntil === null ? update.read : state.lastReadable;
    if (read === null) return { ...none, now, failed, blockedUntil };
    const value = read(minutes, now);
    const coverage = toCoverage(value, offset, minutes);
    const estimate = update.estimateIntelHull;
    const systemKills = update.systemKillsAt?.(now) ?? update.systemKills;
    return {
      ...coverage,
      ...(systemKills === undefined ? {} : { systemKills }),
      minutes,
      reports: currentReports(toReports(value, offset), now, minutes),
      records: toRecords(value, offset).filter(({ at }) => now - at < minutes * 60_000),
      now,
      complete:
        status === "live" &&
        !failed &&
        !incomplete &&
        coverage.historyFrom === null &&
        !coverage.truncated &&
        !coverage.recordsTruncated,
      contactsMissing: !value.personalized,
      loaded: true,
      failed,
      blockedUntil,
      liveKillLinks,
      ...(status === "live" &&
        !failed &&
        !incomplete &&
        estimate !== undefined && {
          estimateIntelHull: (target: IntelHullTarget) => estimate(target, now),
        }),
    };
  }, [login, minutes, none, state, sessionRevision]);

  const [shared, setShared] = useState(projected);
  const reports = shareReports(shared.reports, projected.reports);
  const records = shareKillRecords(shared.records, projected.records);
  const result = useMemo(() => ({ ...projected, reports, records }), [projected, reports, records]);
  if (shared !== result) setShared(result);
  return result;
}
