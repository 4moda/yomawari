import {
  FeedReadDeferred,
  type FeedReadBudget,
  type FeedReadBudgetState,
} from "./feed-read-budget.port";
import { FeedSourceError, type FeedFile, type FeedSource } from "./killmail-feed.port";
import {
  FEED_MAX_RETRY_AFTER_MS,
  FEED_REQUEST_GAP_MS,
  scheduleFeedRead,
  type FeedReadOutcome,
  type FeedReadScheduleState,
} from "./schedule-feed-read.usecase";

// Covers the bounded claim write and HTTP timeout.
const IN_FLIGHT_MS = 15_000;
const INITIAL: FeedReadBudgetState = {
  lastRequestMs: 0,
  sequenceAskedMs: 0,
  missesMs: [],
  blockedUntilMs: 0,
  pendingUntilMs: 0,
};

function toScheduleState(budget: FeedReadBudgetState): FeedReadScheduleState {
  return {
    next: null,
    head: 0,
    misses: 0,
    skipped: 0,
    failures: 0,
    tipRetryAtMs: 0,
    checkHead: false,
    blockedUntilMs: budget.blockedUntilMs,
    lastRequestMs: budget.lastRequestMs,
    sequenceAskedMs: budget.sequenceAskedMs,
    missesMs: budget.missesMs,
    pendingUntilMs: budget.pendingUntilMs,
  };
}

function outcomeOfError(error: FeedSourceError): FeedReadOutcome {
  if (error.kind === "missing") return { kind: "missing" };
  if (error.kind === "rateLimited")
    return { kind: "rateLimited", retryAfterMs: error.retryAfterMs };
  return { kind: "failed" };
}

/**
 * Check before an upstream read, not afterwards. A crash while the request is in
 * flight must not erase a possible 403/429 or restart the request/404 budget.
 */
export class ThrottleFeedSource implements FeedSource {
  constructor(
    private readonly source: FeedSource,
    private readonly budget: FeedReadBudget,
    private readonly revision: () => string,
    private readonly now = Date.now,
  ) {}

  readSequence(): Promise<number> {
    return this.read(
      true,
      () => this.source.readSequence(),
      () => false,
    );
  }

  readFile(sequence: number): Promise<FeedFile> {
    return this.read(
      false,
      () => this.source.readFile(sequence),
      (file) => file === "missing",
    );
  }

  private async read<T>(sequence: boolean, ask: () => Promise<T>, isMiss: (value: T) => boolean) {
    const saved = await this.budget.load();
    const before = saved?.state ?? INITIAL;
    const now = this.now();
    const checked = scheduleFeedRead(now, toScheduleState(before), { kind: "idle", sequence });
    if (checked.nextAllowedAtMs > now) throw new FeedReadDeferred(checked.nextAllowedAtMs);

    const revision = this.revision();
    const claimed: FeedReadBudgetState = {
      ...before,
      lastRequestMs: now,
      sequenceAskedMs: sequence ? now : before.sequenceAskedMs,
      missesMs: checked.state.missesMs,
      // If a response cannot be classified after starting a request, the actual
      // Retry-After is unknown. Honor the shared reader's largest supported value.
      pendingUntilMs: now + FEED_MAX_RETRY_AFTER_MS + IN_FLIGHT_MS,
    };
    if (!(await this.budget.compareAndSet(saved?.revision ?? null, { revision, state: claimed })))
      throw new FeedReadDeferred(now + FEED_REQUEST_GAP_MS);

    let result: T;
    try {
      result = await ask();
    } catch (error) {
      if (error instanceof FeedSourceError)
        await this.settle(revision, claimed, sequence, outcomeOfError(error));
      throw error;
    }
    await this.settle(revision, claimed, sequence, {
      kind: isMiss(result) ? "missing" : "ok",
    });
    return result;
  }

  private async settle(
    revision: string,
    claimed: FeedReadBudgetState,
    sequence: boolean,
    outcome: FeedReadOutcome,
  ): Promise<void> {
    const now = Math.max(this.now(), claimed.lastRequestMs);
    const settled = scheduleFeedRead(now, toScheduleState(claimed), outcome);
    const state: FeedReadBudgetState = {
      ...claimed,
      lastRequestMs: now,
      sequenceAskedMs: sequence ? now : claimed.sequenceAskedMs,
      blockedUntilMs: settled.state.blockedUntilMs,
      pendingUntilMs: 0,
      missesMs: settled.state.missesMs,
    };
    if (!(await this.budget.compareAndSet(revision, { revision: this.revision(), state })))
      throw new Error("Feed request claim is no longer current.");
  }
}
