import {
  FeedReadDeferred,
  type FeedReadBudget,
  type FeedReadBudgetState,
} from "./feed-read-budget.port";
import { FeedSourceError, type FeedFile, type FeedSource } from "./killmail-feed.port";
import {
  FEED_AFTER_MISS_MS,
  FEED_BLOCKED_WAIT_MS,
  FEED_MAX_RETRY_AFTER_SECONDS,
  FEED_MISSES_PER_MINUTE,
  FEED_REQUEST_GAP_MS,
  FEED_SEQUENCE_GAP_MS,
} from "./run-killmail-feed.usecase";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
// Covers the bounded claim write and HTTP timeout.
const IN_FLIGHT_MS = 15_000;
const INITIAL: FeedReadBudgetState = {
  lastRequestMs: 0,
  sequenceAskedMs: 0,
  missesMs: [],
  blockedUntilMs: 0,
  pendingUntilMs: 0,
};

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
    const startMs = Math.floor(now / HOUR_MS) * HOUR_MS;
    // A pre-upgrade row cannot prove how much of this hour's allowance remains.
    // Wait for the next boundary instead of silently resetting an unknown budget.
    if (saved && before.hour === undefined && before.lastRequestMs >= startMs)
      throw new FeedReadDeferred(startMs + HOUR_MS);
    const hour =
      before.hour && before.hour.startMs >= startMs
        ? before.hour
        : { startMs, misses: 0, sequenceRequests: 0 };
    const missesMs = before.missesMs.filter((ms) => ms > now - MINUTE_MS);
    const retryAtMs = Math.max(
      before.pendingUntilMs,
      before.blockedUntilMs,
      before.lastRequestMs + FEED_REQUEST_GAP_MS,
      (missesMs.at(-1) ?? 0) + FEED_AFTER_MISS_MS,
      missesMs.length >= FEED_MISSES_PER_MINUTE ? (missesMs[0] ?? 0) + MINUTE_MS : 0,
      sequence ? before.sequenceAskedMs + FEED_SEQUENCE_GAP_MS : 0,
      hour.startMs > startMs || hour.misses >= 49 || (sequence && hour.sequenceRequests >= 9)
        ? hour.startMs + HOUR_MS
        : 0,
    );
    if (retryAtMs > now) throw new FeedReadDeferred(retryAtMs);

    const revision = this.revision();
    const claimed: FeedReadBudgetState = {
      ...before,
      lastRequestMs: now,
      sequenceAskedMs: sequence ? now : before.sequenceAskedMs,
      missesMs,
      hour: { ...hour, sequenceRequests: hour.sequenceRequests + (sequence ? 1 : 0) },
      // If a response cannot be classified after starting a request, the actual
      // Retry-After is unknown. Honor the shared reader's largest supported value.
      pendingUntilMs: now + FEED_MAX_RETRY_AFTER_SECONDS * 1000 + IN_FLIGHT_MS,
    };
    if (!(await this.budget.compareAndSet(saved?.revision ?? null, { revision, state: claimed })))
      throw new FeedReadDeferred(now + FEED_REQUEST_GAP_MS);

    let result: T;
    try {
      result = await ask();
    } catch (error) {
      if (error instanceof FeedSourceError)
        await this.settle(revision, claimed, sequence, error.status === 404, error);
      throw error;
    }
    await this.settle(revision, claimed, sequence, isMiss(result));
    return result;
  }

  private async settle(
    revision: string,
    claimed: FeedReadBudgetState,
    sequence: boolean,
    missed: boolean,
    response?: FeedSourceError,
  ): Promise<void> {
    const now = Math.max(this.now(), claimed.lastRequestMs);
    const startMs = Math.floor(now / HOUR_MS) * HOUR_MS;
    const hour =
      claimed.hour?.startMs === startMs
        ? claimed.hour
        : { startMs, misses: 0, sequenceRequests: sequence ? 1 : 0 };
    const blocked = response?.status === 403 || response?.status === 429;
    const blockedUntilMs = blocked
      ? now +
        Math.max(
          FEED_BLOCKED_WAIT_MS,
          Math.min(response.retryAfterSeconds, FEED_MAX_RETRY_AFTER_SECONDS) * 1000,
        )
      : claimed.blockedUntilMs;
    const state: FeedReadBudgetState = {
      ...claimed,
      lastRequestMs: now,
      sequenceAskedMs: sequence ? now : claimed.sequenceAskedMs,
      blockedUntilMs,
      pendingUntilMs: 0,
      missesMs: missed ? [...claimed.missesMs, now] : claimed.missesMs,
      hour: { ...hour, misses: hour.misses + (missed ? 1 : 0) },
    };
    if (!(await this.budget.compareAndSet(revision, { revision: this.revision(), state })))
      throw new Error("Feed request claim is no longer current.");
  }
}
