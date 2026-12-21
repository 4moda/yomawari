export interface FeedReadBudgetState {
  readonly lastRequestMs: number;
  readonly sequenceAskedMs: number;
  readonly missesMs: readonly number[];
  readonly blockedUntilMs: number;
  /** Keep a conservative stop until this time if the request's outcome was not saved. */
  readonly pendingUntilMs: number;
  /** UTC-hour counters. Missing only on pre-hour-budget checkpoints. */
  readonly hour?:
    | {
        readonly startMs: number;
        readonly misses: number;
        readonly sequenceRequests: number;
      }
    | undefined;
}

export interface VersionedFeedReadBudget {
  readonly revision: string;
  readonly state: FeedReadBudgetState;
}

export interface FeedReadBudget {
  load(): Promise<VersionedFeedReadBudget | null>;
  /** False means another writer won; other store errors must propagate. */
  compareAndSet(
    expectedRevision: string | null,
    replacement: VersionedFeedReadBudget,
  ): Promise<boolean>;
}

/** No upstream call was made. The scheduled runner can return until its next invocation. */
export class FeedReadDeferred extends Error {
  constructor(readonly retryAtMs: number) {
    super("Feed read postponed by the persisted request budget.");
  }
}
