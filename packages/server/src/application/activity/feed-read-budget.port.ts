export interface FeedReadBudgetState {
  readonly lastRequestMs: number;
  readonly sequenceAskedMs: number;
  readonly missesMs: readonly number[];
  readonly blockedUntilMs: number;
}

export interface FeedReadBudget {
  load(): Promise<FeedReadBudgetState | null>;
  save(state: FeedReadBudgetState): Promise<void>;
}

/** No upstream call was made. The scheduled runner can return until its next invocation. */
export class FeedReadDeferred extends Error {
  constructor(readonly retryAtMs: number) {
    super("Feed read postponed by the persisted request budget.");
  }
}
