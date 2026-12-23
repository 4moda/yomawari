import {
  FeedReadBlocked,
  FeedReadDeferred,
  type FeedReadBudget,
  type FeedReadBudgetState,
} from "./feed-read-budget.port";
import { FeedSourceError, type FeedFile, type FeedSource } from "./killmail-feed.port";
import {
  scheduleFeedRead,
  type FeedReadOutcome,
  type FeedReadScheduleState,
} from "./schedule-feed-read.usecase";

const INITIAL: FeedReadBudgetState = {
  lastRequestMs: 0,
  sequenceAskedMs: 0,
  missesMs: [],
  blockedUntilMs: 0,
  consecutiveRateLimits: 0,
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
    consecutiveRateLimits: budget.consecutiveRateLimits,
    lastRequestMs: budget.lastRequestMs,
    sequenceAskedMs: budget.sequenceAskedMs,
    missesMs: budget.missesMs,
  };
}

function outcomeOfError(error: unknown): FeedReadOutcome {
  if (!(error instanceof FeedSourceError)) return { kind: "failed" };
  if (error.kind === "missing") return { kind: "missing" };
  if (error.kind === "rateLimited")
    return { kind: "rateLimited", retryAfterMs: error.retryAfterMs };
  return { kind: "failed" };
}

/**
 * Checks the saved limits before each upstream read and saves its result afterwards. There is no
 * lock: the Feed Lambda's reserved concurrency of 1 keeps two readers from overlapping.
 */
export class ThrottleFeedSource implements FeedSource {
  constructor(
    private readonly source: FeedSource,
    private readonly budget: FeedReadBudget,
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
    const before = (await this.budget.load()) ?? INITIAL;
    const askedAtMs = this.now();
    const checked = scheduleFeedRead(askedAtMs, toScheduleState(before), {
      kind: "idle",
      sequence,
    });
    if (checked.nextAllowedAtMs > askedAtMs)
      throw new FeedReadDeferred(checked.nextAllowedAtMs, before.blockedUntilMs > askedAtMs);

    const save = async (outcome: FeedReadOutcome, error?: FeedSourceError) => {
      const now = Math.max(this.now(), askedAtMs);
      const { state } = scheduleFeedRead(now, toScheduleState(before), outcome);
      if (outcome.kind === "rateLimited") {
        const httpStatus = error?.httpStatus;
        console.warn(
          JSON.stringify({
            event: "feed_rate_limited",
            request: sequence ? "sequence" : "file",
            httpStatus: httpStatus ?? null,
            reason:
              error?.blockReason ??
              (httpStatus === 403 ? "forbidden" : httpStatus === 429 ? "too_many_requests" : null),
            retryAfterMs: outcome.retryAfterMs,
            consecutiveRateLimits: state.consecutiveRateLimits,
            waitMs: state.blockedUntilMs - now,
            retryAt: new Date(state.blockedUntilMs).toISOString(),
          }),
        );
      }
      await this.budget.save({
        lastRequestMs: now,
        sequenceAskedMs: sequence ? now : before.sequenceAskedMs,
        missesMs: state.missesMs,
        blockedUntilMs: state.blockedUntilMs,
        consecutiveRateLimits: state.consecutiveRateLimits,
      });
      if (before.consecutiveRateLimits > 0 && state.consecutiveRateLimits === 0) {
        console.info(
          JSON.stringify({
            event: "feed_rate_limit_recovered",
            previousConsecutiveRateLimits: before.consecutiveRateLimits,
            response: outcome.kind,
          }),
        );
      }
      return state;
    };

    let result: T;
    try {
      result = await ask();
    } catch (error) {
      const state = await save(
        outcomeOfError(error),
        error instanceof FeedSourceError ? error : undefined,
      );
      if (error instanceof FeedSourceError && error.kind === "rateLimited")
        throw new FeedReadBlocked(error, state.blockedUntilMs);
      throw error;
    }
    await save({
      kind: isMiss(result) ? "missing" : result === "unreadable" ? "unreadable" : "ok",
    });
    return result;
  }
}
