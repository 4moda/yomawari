import type { FeedState } from "./killmail-feed.port";
import type { LatestKillmails, NamedKillmail } from "./killmail-files.port";

export const MAX_FEED_HISTORY_FILES = 20_000;

/** Latest, notifications and the history changes are pinned by immutable staged bytes. */
export interface FeedGeneration {
  readonly id: string;
  readonly historyFiles: number;
  readonly latest: boolean;
  readonly notification: boolean;
}

export interface PendingFeedGeneration extends FeedGeneration {
  readonly historyWritten: number;
  readonly latestWritten: boolean;
}

export interface FeedCheckpoint {
  readonly revision: number;
  /** Generation of the last fully published source checkpoint, if any. */
  readonly generation: string | null;
  readonly pending: PendingFeedGeneration | null;
}

export interface FeedCheckpointStore {
  load(): Promise<FeedCheckpoint | null>;
  compareAndSet(expectedRevision: number | null, replacement: FeedCheckpoint): Promise<boolean>;
}

export interface StagedFeedFiles {
  verifyCheckpoint(id: string): Promise<void>;
  publishHistory(id: string, index: number): Promise<void>;
  publishLatest(id: string): Promise<void>;
  readNotification(id: string): Promise<string>;
}

/**
 * The staged files of this generation are missing or have content this version cannot use.
 * A failed request must never become this error: whoever catches it drops the generation.
 */
export class UnreadableFeedGeneration extends Error {
  constructor(
    readonly generation: string,
    options?: ErrorOptions,
  ) {
    super("Unreadable Feed generation.", options);
  }
}

export interface FeedNotificationPublisher {
  publish(body: string): Promise<void>;
}

/** One message for the open pages. `id` is the one in `body`. */
export interface FeedNotification {
  readonly id: string;
  readonly body: string;
}

export interface FeedNotifications extends FeedNotificationPublisher {
  /** `replay` marks kills that are not new. */
  compose(kills: readonly NamedKillmail[], replay: boolean): FeedNotification;
}

/** What a scheduled run reads from and hands on to the next run. */
export interface ScheduledFeedState extends FeedState {
  /** The systems whose history has changed since then. */
  historyWrittenSince(atMs: number): readonly number[];
}

export interface FeedGenerations<State extends ScheduledFeedState> extends StagedFeedFiles {
  /** The state of a published generation. The caller owns it from then on. */
  takeState(id: string): Promise<State>;
  /** An empty state that numbers new kills after the published ones. */
  newState(): Promise<State>;
  /** Saves everything a publication needs under a new generation, and returns its ID. */
  stage(
    state: State,
    files: {
      readonly history: readonly number[];
      readonly latest: LatestKillmails | null;
      /** The bodies, at most one for new kills and one for the others. */
      readonly notifications: readonly string[];
    },
  ): Promise<string>;
  close(): void;
}
