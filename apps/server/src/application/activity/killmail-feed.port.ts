import type { Killmail } from "@yomawari/domain/activity/killmail.entity";
import type { KillmailObserved } from "@yomawari/domain/activity/killmail-observed.event";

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

export interface FeedState {
  position(): FeedPosition | null;
  recentKills(cutoffMs: number): readonly FeedKill[];
  commit(position: FeedPosition, clear: boolean, added: FeedKill | null, cutoffMs: number): void;
  blockedUntilMs(): number;
  block(untilMs: number): void;
  sequenceAskedMs(): number;
  markSequenceAsked(atMs: number): void;
  addMiss(atMs: number, keepSinceMs: number): void;
  missesSince(sinceMs: number): readonly number[];
}

export interface FeedEvents {
  publish(event: KillmailObserved, file: FeedKill): void | Promise<void>;
}

export class FeedSourceError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterSeconds = 0,
  ) {
    super(message);
  }
}
