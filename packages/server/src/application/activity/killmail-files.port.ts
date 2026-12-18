import type { Killmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { createToken } from "../../di/token";

export const HISTORY_INTERVAL_MS = 60 * 60 * 1000;
export const HISTORY_KILLS = 100;
export const HISTORY_CACHE_SECONDS = 20 * 60;

interface KillmailNames {
  readonly names: Readonly<Record<string, string>>;
  readonly tickers: Readonly<Record<string, string>>;
}

export interface PublishedKillmail extends Omit<Killmail, "occurredAt" | "sequence"> {
  readonly sequence: number;
  /** Local publication order, independent of the upstream R2Z2 sequence. */
  readonly cursor?: number;
  readonly occurredAt: string;
  readonly publishedAt: string;
}

export interface LatestEntry extends PublishedKillmail {
  readonly addedAt: string;
}

export interface NamedKillmail extends KillmailNames {
  readonly killmail: PublishedKillmail;
}

export interface Coverage {
  readonly collectingSince: string;
  readonly since: string;
  readonly updatedAt: string;
  readonly caughtUp: boolean;
  readonly blockedUntil: string | null;
  readonly gaps: readonly { readonly from: string; readonly to: string }[];
}

export interface LatestKillmails extends KillmailNames {
  readonly v: 1;
  readonly generatedAt: string;
  readonly lastSequence: number;
  readonly lastCursor?: number;
  readonly coverage: Coverage;
  readonly killmails: readonly LatestEntry[];
}

export interface SystemKillmails extends KillmailNames {
  readonly v: 1;
  readonly systemId: number;
  readonly updatedAt: string;
  readonly killmails: readonly PublishedKillmail[];
}

export interface KillmailFiles {
  latestKillmails(nowMs: number): LatestKillmails | null;
  systemKillmails(systemId: number): SystemKillmails | null;
}

export const KILLMAIL_FILES_TOKEN = createToken<KillmailFiles>("activity.KillmailFiles");
