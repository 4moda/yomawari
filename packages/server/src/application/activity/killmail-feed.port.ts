import type { Killmail } from "@yomawari/shared/domain/activity/killmail.entity";
import type { KillmailObserved } from "@yomawari/shared/domain/activity/killmail-observed.event";
import type { KillmailFiles, NamedKillmail } from "./killmail-files.port";

export interface FeedPosition {
  readonly next: number | null;
  readonly older: number | null;
  readonly olderGaps: number;
  readonly head: number;
  readonly oldestMs: number | null;
  readonly lastAnswerMs: number;
  readonly lastAskMs: number;
  readonly catchingUp: boolean;
  readonly tipRetryAtMs: number;
  readonly misses: number;
  readonly skipped: number;
  readonly checkHead?: boolean;
  /** Local only. The scheduled reader keeps its count with the persistent request budget. */
  readonly consecutiveRateLimits?: number;
  readonly files?: FeedFileProgress;
}

export interface FeedFileProgress {
  readonly collectingSinceMs: number;
  readonly sinceMs: number;
  readonly oldestMs: number;
  readonly latestForwardMs: number;
  readonly forwardGapFromMs: number | null;
  readonly backfillGapToMs: number | null;
  readonly gaps: readonly { readonly fromMs: number; readonly toMs: number }[];
  readonly lastSequence: number;
  readonly caughtUpUntilMs: number;
}

export interface FeedKill {
  readonly kill: Killmail;
  readonly publishedMs: number;
  readonly sequence?: number;
}

export type FeedFile = FeedKill | "missing" | "unreadable";

export interface FeedSource {
  readSequence(): Promise<number>;
  readFile(sequence: number): Promise<FeedFile>;
}

export interface FeedFileWrite {
  readonly nowMs: number;
  /** Seed rows restored from a legacy store. They are never published to live listeners. */
  readonly entries: readonly NamedKillmail[];
  readonly current?: NamedKillmail;
}

export interface FeedState extends KillmailFiles {
  position(): FeedPosition | null;
  recentKills(cutoffMs: number): readonly FeedKill[];
  /** Returns the current publication only if its row and cursor committed. */
  commit(
    position: FeedPosition,
    clear: boolean,
    added: FeedKill | null,
    cutoffMs: number,
    files?: FeedFileWrite,
  ): NamedKillmail | undefined;
  filesDue(nowMs: number): boolean;
  blockedUntilMs(): number;
  block(untilMs: number): void;
  sequenceAskedMs(): number;
  markSequenceAsked(atMs: number): void;
  addMiss(atMs: number, keepSinceMs: number): void;
  missesSince(sinceMs: number): readonly number[];
}

export interface FeedEvents {
  publish(
    event: KillmailObserved,
    file: FeedKill,
    named?: NamedKillmail,
    replay?: boolean,
  ): void | Promise<void>;
}

export type FeedSourceFailureKind = "missing" | "rateLimited" | "failed";

export type FeedBlockReason =
  "temporarily_blocked" | "excessive_404s" | "sequence_polling" | "request_rate";

export class FeedSourceError extends Error {
  constructor(
    message: string,
    readonly kind: FeedSourceFailureKind,
    /** Server-requested pause in milliseconds (only meaningful when rate-limited). */
    readonly retryAfterMs = 0,
    /** Whether repeating the same request may succeed later (e.g. upstream server errors). */
    readonly retryable = false,
    readonly httpStatus?: 403 | 429,
    readonly blockReason?: FeedBlockReason,
  ) {
    super(message);
  }
}
