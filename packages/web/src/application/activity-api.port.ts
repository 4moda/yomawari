import type {
  KillRecordDto,
  RecentKillsResponse,
  SystemActivityResponse,
  SystemKillsResponse,
} from "@yomawari/shared/activity";
import type { ReportMinutes } from "@yomawari/shared/settings";
import type { ApiResult } from "./api-result.port";
import type { IntelHullEvidence, IntelHullTarget } from "./intel-hull-evidence.usecase";

export interface KillReportSession {
  readonly characterId: number;
  readonly createdAt: string;
}

/** Exact authenticated browser session for the existing killmail socket. */
export function streamSessionKey(
  session: KillReportSession & { readonly expiresAt: string; readonly scopes: readonly string[] },
): string {
  return JSON.stringify([
    session.characterId,
    session.createdAt,
    session.expiresAt,
    [...new Set(session.scopes)].sort(),
  ]);
}

/** Browser projection only; the source files and shared wire DTOs do not carry this identity. */
export type BrowserKillRecord = KillRecordDto & { readonly attackerIdentity?: string };
export type BrowserRecentKills = Omit<RecentKillsResponse, "records"> & {
  readonly records: readonly BrowserKillRecord[];
};

export interface KillReportUpdate {
  readonly status:
    "connecting" | "syncing" | "live" | "unavailable" | "disconnected" | "unauthenticated";
  readonly offset: number;
  /** When the feed was last known to work, in the server's time; null before the first answer. */
  readonly checkedAt: number | null;
  readonly incomplete: boolean;
  readonly blockedUntil: string | null;
  readonly liveKillIds: readonly number[];
  readonly read: ((minutes: ReportMinutes, now: number) => BrowserRecentKills) | null;
  /** Shared live projection with lazily loaded selected-system history. No extra socket. */
  readonly systemKills?: (
    systemId: number,
    freshHistory?: boolean,
  ) => Promise<ApiResult<SystemKillsResponse>>;
  /** Reproject a selected dock when standing expires on an ordinary display tick. */
  readonly systemKillsAt?: (now: number) => KillReportUpdate["systemKills"];
  readonly estimateIntelHull?: (target: IntelHullTarget, now: number) => IntelHullEvidence | null;
}

/** The activity API as the universe map and the system panel need it. Implemented in infrastructure. */
export interface ActivityApi {
  /** Reads aggregated per-system activity counts (1h ESI stats + recent kills). */
  systems(): Promise<ApiResult<SystemActivityResponse>>;
  /** Reads who was seen where in the last `minutes`. */
  recentKills(minutes: ReportMinutes): Promise<ApiResult<BrowserRecentKills>>;
  subscribeKillReports(
    session: KillReportSession,
    receive: (update: KillReportUpdate) => void,
  ): () => void;
  /** Reads one system's latest killmails, newest first. */
  systemKills(systemId: number): Promise<ApiResult<SystemKillsResponse>>;
}
