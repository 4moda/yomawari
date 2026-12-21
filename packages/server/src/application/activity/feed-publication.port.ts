export const MAX_FEED_HISTORY_FILES = 20_000;

/** All file bodies and notifications are pinned by immutable staged bytes or a staged snapshot. */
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

export interface FeedNotificationPublisher {
  publish(body: string): Promise<void>;
}
