export const FEED_AFTER_MISS_MS = 6_000;
const MINUTE_MS = 60 * 1000;
/** Between requests: 10 a second. R2Z2 allows one IP address 15. */
export const FEED_REQUEST_GAP_MS = 100;
/**
 * Before asking again for a file that was not there; R2Z2 asks for at least 6 seconds. At most 5
 * 404s a minute, well below the 11 that R2Z2 names.
 */
export const FEED_TIP_WAIT_MS = 12_000;
/** The wait doubles while the same file stays missing, up to this. */
const MAX_TIP_WAIT_MS = MINUTE_MS;
/** The most 404s in any minute, also over restarts: nothing is asked beyond. */
export const FEED_MISSES_PER_MINUTE = 6;
/** `sequence.json` is asked for at most this often. */
export const FEED_SEQUENCE_GAP_MS = 5 * MINUTE_MS;
/** This many missing numbers in a row below the head: start over at the head, not one by one. */
const SKIP_LIMIT = 10;
const MAX_BACKOFF_MS = 5 * MINUTE_MS;
const RATE_LIMIT_WAIT_MINUTES = [5, 10, 20, 40] as const;
const MAX_RATE_LIMIT_WAIT_MINUTES = 60;
export const FEED_MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;
export const FEED_MAX_RETRY_AFTER_MS = FEED_MAX_RETRY_AFTER_SECONDS * 1000;
/** The longest single sleep, so that a sleeping PC does not stretch a long wait. */
export const FEED_MAX_SLEEP_MS = MINUTE_MS;

export type FeedReadOutcome =
  | { readonly kind: "idle"; readonly sequence?: boolean }
  | { readonly kind: "ok" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "missing" }
  | { readonly kind: "rateLimited"; readonly retryAfterMs: number }
  | { readonly kind: "failed" };

export interface FeedReadScheduleState {
  readonly next: number | null;
  readonly head: number;
  readonly misses: number;
  readonly skipped: number;
  readonly failures: number;
  readonly tipRetryAtMs: number;
  readonly checkHead: boolean;
  readonly blockedUntilMs: number;
  readonly consecutiveRateLimits: number;
  readonly lastRequestMs: number;
  readonly sequenceAskedMs: number;
  readonly missesMs: readonly number[];
  readonly hasOlder?: boolean;
}

export interface FeedReadSchedule {
  readonly state: FeedReadScheduleState;
  /** Earliest timestamp (ms) when the next upstream request is allowed. */
  readonly nextAllowedAtMs: number;
  /** Suggested delay (ms) before the next step or retry. */
  readonly delayMs: number;
  /** True when missing numbers below the head reached SKIP_LIMIT. */
  readonly restartAtHead: boolean;
}

/**
 * Pure rule for the next R2Z2 cursor position and wait deadline, shared by local
 * and cloud readers. Communication and persistence remain in the callers.
 */
export function scheduleFeedRead(
  nowMs: number,
  previous: FeedReadScheduleState,
  outcome: FeedReadOutcome,
): FeedReadSchedule {
  const recentMisses = previous.missesMs.filter((ms) => ms > nowMs - MINUTE_MS);
  const missesMs = outcome.kind === "missing" ? [...recentMisses, nowMs] : recentMisses;
  const consecutiveRateLimits =
    outcome.kind === "rateLimited"
      ? previous.consecutiveRateLimits + 1
      : outcome.kind === "ok" || outcome.kind === "missing"
        ? 0
        : previous.consecutiveRateLimits;
  const rateLimitWaitMs =
    (RATE_LIMIT_WAIT_MINUTES[consecutiveRateLimits - 1] ?? MAX_RATE_LIMIT_WAIT_MINUTES) * MINUTE_MS;
  const blockedUntilMs =
    outcome.kind === "rateLimited"
      ? Math.max(
          previous.blockedUntilMs,
          nowMs +
            Math.max(
              rateLimitWaitMs,
              Number.isFinite(outcome.retryAfterMs)
                ? Math.min(Math.max(outcome.retryAfterMs, 0), FEED_MAX_RETRY_AFTER_MS)
                : 0,
            ),
        )
      : previous.blockedUntilMs;
  const missWindowAllowedAtMs =
    missesMs.length >= FEED_MISSES_PER_MINUTE
      ? (missesMs[missesMs.length - FEED_MISSES_PER_MINUTE] ?? 0) + MINUTE_MS
      : 0;
  const baseNextAllowedAtMs = Math.max(
    blockedUntilMs,
    previous.lastRequestMs + FEED_REQUEST_GAP_MS,
    (missesMs.at(-1) ?? 0) + FEED_AFTER_MISS_MS,
    missWindowAllowedAtMs,
    outcome.kind === "idle" && outcome.sequence === true
      ? previous.sequenceAskedMs + FEED_SEQUENCE_GAP_MS
      : 0,
  );
  const common: FeedReadScheduleState = {
    ...previous,
    blockedUntilMs,
    consecutiveRateLimits,
    missesMs,
  };

  if (outcome.kind === "idle") {
    return {
      state: common,
      nextAllowedAtMs: baseNextAllowedAtMs,
      delayMs: Math.min(Math.max(baseNextAllowedAtMs - nowMs, 0), FEED_MAX_SLEEP_MS),
      restartAtHead: false,
    };
  }

  if (outcome.kind === "rateLimited") {
    return {
      state: { ...common, lastRequestMs: nowMs },
      nextAllowedAtMs: Math.max(baseNextAllowedAtMs, blockedUntilMs),
      delayMs: Math.min(Math.max(blockedUntilMs - nowMs, 0), FEED_MAX_SLEEP_MS),
      restartAtHead: false,
    };
  }

  if (outcome.kind === "failed") {
    if (blockedUntilMs > nowMs) {
      return {
        state: { ...common, lastRequestMs: nowMs },
        nextAllowedAtMs: Math.max(baseNextAllowedAtMs, blockedUntilMs),
        delayMs: Math.min(blockedUntilMs - nowMs, FEED_MAX_SLEEP_MS),
        restartAtHead: false,
      };
    }
    const failures = previous.failures + 1;
    const delayMs = Math.min(FEED_TIP_WAIT_MS * 2 ** (failures - 1), MAX_BACKOFF_MS);
    return {
      state: { ...common, failures, lastRequestMs: nowMs },
      nextAllowedAtMs: Math.max(baseNextAllowedAtMs, nowMs + delayMs),
      delayMs,
      restartAtHead: false,
    };
  }

  if (outcome.kind === "ok" || outcome.kind === "unreadable") {
    const delayMs = outcome.kind === "unreadable" ? FEED_TIP_WAIT_MS : FEED_REQUEST_GAP_MS;
    return {
      state: {
        ...common,
        next: previous.next === null ? null : previous.next + 1,
        misses: 0,
        skipped: 0,
        failures: 0,
        lastRequestMs: nowMs,
      },
      nextAllowedAtMs: Math.max(baseNextAllowedAtMs, nowMs + delayMs),
      delayMs,
      restartAtHead: false,
    };
  }

  // outcome.kind === "missing"
  const misses = previous.misses + 1;
  const tipWaitMs = Math.min(FEED_TIP_WAIT_MS * 2 ** (misses - 1), MAX_TIP_WAIT_MS);
  const tipRetryAtMs = nowMs + tipWaitMs;
  if (previous.next !== null && previous.next >= previous.head) {
    const checkHead = previous.sequenceAskedMs + FEED_SEQUENCE_GAP_MS <= nowMs;
    const delayMs =
      checkHead || previous.hasOlder === true
        ? FEED_AFTER_MISS_MS
        : Math.max(tipRetryAtMs - nowMs, FEED_REQUEST_GAP_MS);
    return {
      state: {
        ...common,
        misses,
        failures: 0,
        tipRetryAtMs,
        checkHead,
        lastRequestMs: nowMs,
      },
      nextAllowedAtMs: Math.max(baseNextAllowedAtMs, nowMs + FEED_AFTER_MISS_MS),
      delayMs,
      restartAtHead: false,
    };
  }
  if (previous.next !== null && previous.next < previous.head) {
    const skipped = previous.skipped + 1;
    if (skipped >= SKIP_LIMIT) {
      return {
        state: {
          ...common,
          next: previous.head,
          misses: 0,
          skipped: 0,
          failures: 0,
          tipRetryAtMs: 0,
          checkHead: false,
          lastRequestMs: nowMs,
        },
        nextAllowedAtMs: Math.max(baseNextAllowedAtMs, nowMs + FEED_AFTER_MISS_MS),
        delayMs: FEED_AFTER_MISS_MS,
        restartAtHead: true,
      };
    }
    const skipTipRetryAtMs = nowMs + FEED_TIP_WAIT_MS;
    const delayMs =
      previous.hasOlder === true
        ? FEED_AFTER_MISS_MS
        : Math.max(skipTipRetryAtMs - nowMs, FEED_REQUEST_GAP_MS);
    return {
      state: {
        ...common,
        next: previous.next + 1,
        misses: 0,
        skipped,
        failures: 0,
        tipRetryAtMs: skipTipRetryAtMs,
        lastRequestMs: nowMs,
      },
      nextAllowedAtMs: Math.max(baseNextAllowedAtMs, nowMs + FEED_AFTER_MISS_MS),
      delayMs,
      restartAtHead: false,
    };
  }
  return {
    state: { ...common, misses, failures: 0, lastRequestMs: nowMs },
    nextAllowedAtMs: baseNextAllowedAtMs,
    delayMs: Math.min(Math.max(baseNextAllowedAtMs - nowMs, 0), FEED_MAX_SLEEP_MS),
    restartAtHead: false,
  };
}
