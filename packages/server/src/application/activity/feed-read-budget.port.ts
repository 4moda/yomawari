import { FeedSourceError } from "./killmail-feed.port";

export interface FeedReadBudgetState {
  readonly lastRequestMs: number;
  readonly sequenceAskedMs: number;
  readonly missesMs: readonly number[];
  readonly blockedUntilMs: number;
  readonly consecutiveRateLimits: number;
}

export interface FeedReadBudget {
  load(): Promise<FeedReadBudgetState | null>;
  save(state: FeedReadBudgetState): Promise<void>;
}

/** No upstream call was made. The scheduled runner can return until its next invocation. */
export class FeedReadDeferred extends Error {
  constructor(
    readonly retryAtMs: number,
    readonly rateLimitBackoff = false,
  ) {
    super("Feed read postponed by the persisted request budget.");
  }
}

/** The scheduled reader has already calculated and saved the backoff. */
export class FeedReadBlocked extends FeedSourceError {
  constructor(
    error: FeedSourceError,
    readonly blockedUntilMs: number,
  ) {
    super(
      error.message,
      "rateLimited",
      error.retryAfterMs,
      false,
      error.httpStatus,
      error.blockReason,
    );
  }
}
