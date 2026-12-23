import { describe, expect, it } from "vitest";
import {
  FEED_AFTER_MISS_MS,
  FEED_MAX_RETRY_AFTER_MS,
  FEED_MAX_SLEEP_MS,
  FEED_MISSES_PER_MINUTE,
  FEED_REQUEST_GAP_MS,
  FEED_SEQUENCE_GAP_MS,
  FEED_TIP_WAIT_MS,
  scheduleFeedRead,
  type FeedReadScheduleState,
} from "./schedule-feed-read.usecase";

const START = Date.parse("2026-12-12T12:00:00Z");
const MINUTE_MS = 60_000;

function state(overrides: Partial<FeedReadScheduleState> = {}): FeedReadScheduleState {
  return {
    next: 100,
    head: 100,
    misses: 0,
    skipped: 0,
    failures: 0,
    tipRetryAtMs: 0,
    checkHead: false,
    blockedUntilMs: 0,
    consecutiveRateLimits: 0,
    lastRequestMs: 0,
    sequenceAskedMs: START,
    missesMs: [],
    hasOlder: false,
    ...overrides,
  };
}

describe("scheduleFeedRead", () => {
  it("advances the cursor and clears error counters on ok and unreadable reads", () => {
    const ok = scheduleFeedRead(START, state({ misses: 3, skipped: 4, failures: 2 }), {
      kind: "ok",
    });
    expect(ok.state).toMatchObject({ next: 101, misses: 0, skipped: 0, failures: 0 });
    expect(ok.delayMs).toBe(FEED_REQUEST_GAP_MS);
    expect(ok.restartAtHead).toBe(false);

    const unreadable = scheduleFeedRead(START, ok.state, { kind: "unreadable" });
    expect(unreadable.state).toMatchObject({ next: 102, misses: 0, skipped: 0, failures: 0 });
    expect(unreadable.delayMs).toBe(FEED_TIP_WAIT_MS);
  });

  it("doubles missing tip wait up to 60s and asks to check head after sequence cooldown", () => {
    let current = state({ next: 100, head: 100, sequenceAskedMs: START });
    const waits: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const next = scheduleFeedRead(START + i * 1000, current, { kind: "missing" });
      waits.push(next.delayMs);
      expect(next.state.checkHead).toBe(false);
      current = next.state;
    }
    expect(waits).toEqual([12_000, 24_000, 48_000, 60_000, 60_000]);

    const due = scheduleFeedRead(START + FEED_SEQUENCE_GAP_MS, current, { kind: "missing" });
    expect(due.state.checkHead).toBe(true);
    expect(due.delayMs).toBe(FEED_AFTER_MISS_MS);
  });

  it("returns the 6s miss gap during backfill instead of waiting out the tip retry", () => {
    const next = scheduleFeedRead(START, state({ hasOlder: true }), { kind: "missing" });
    expect(next.delayMs).toBe(FEED_AFTER_MISS_MS);
    expect(next.state.tipRetryAtMs).toBe(START + FEED_TIP_WAIT_MS);
  });

  it("skips missing numbers below head and restarts at head after 10 skips", () => {
    let current = state({ next: 90, head: 105, hasOlder: false });
    for (let i = 1; i <= 9; i += 1) {
      const next = scheduleFeedRead(START + i * 1000, current, { kind: "missing" });
      expect(next.restartAtHead).toBe(false);
      expect(next.state).toMatchObject({ next: 90 + i, misses: 0, skipped: i });
      expect(next.delayMs).toBe(FEED_TIP_WAIT_MS);
      current = next.state;
    }

    const restarted = scheduleFeedRead(START + 10_000, current, { kind: "missing" });
    expect(restarted.restartAtHead).toBe(true);
    expect(restarted.state).toMatchObject({
      next: 105,
      misses: 0,
      skipped: 0,
      tipRetryAtMs: 0,
      checkHead: false,
    });
    expect(restarted.delayMs).toBe(FEED_AFTER_MISS_MS);
  });

  it("enforces request gap, 6s post-miss gap, 6 misses per minute, and exact pruning boundary", () => {
    const misses = Array.from(
      { length: FEED_MISSES_PER_MINUTE },
      (_, i) => START - 59_000 + i * 6_000,
    );
    const held = scheduleFeedRead(START, state({ missesMs: misses }), { kind: "idle" });
    expect(held.nextAllowedAtMs).toBe(START - 59_000 + MINUTE_MS);
    expect(held.delayMs).toBe(1_000);

    // At the exact 1-minute boundary, the oldest miss falls out of the window.
    const freed = scheduleFeedRead(START + 1_000, state({ missesMs: misses }), { kind: "idle" });
    expect(freed.state.missesMs).toHaveLength(FEED_MISSES_PER_MINUTE - 1);
    expect(freed.nextAllowedAtMs).toBe((misses.at(-1) ?? 0) + FEED_AFTER_MISS_MS);
    expect(freed.delayMs).toBe(0);

    const requestGap = scheduleFeedRead(START, state({ lastRequestMs: START - 40 }), {
      kind: "idle",
    });
    expect(requestGap.nextAllowedAtMs).toBe(START + FEED_REQUEST_GAP_MS - 40);
    expect(requestGap.delayMs).toBe(FEED_REQUEST_GAP_MS - 40);
  });

  it("enforces the sequence gap without capping nextAllowedAtMs", () => {
    const sequence = scheduleFeedRead(START, state({ sequenceAskedMs: START - MINUTE_MS }), {
      kind: "idle",
      sequence: true,
    });
    expect(sequence.nextAllowedAtMs).toBe(START + 4 * MINUTE_MS);
    expect(sequence.delayMs).toBe(FEED_MAX_SLEEP_MS);
  });

  it("extends consecutive backoff up to 60 minutes without resetting on idle or failure", () => {
    let now = START;
    let current = state();
    for (const minutes of [5, 10, 20, 40, 60, 60]) {
      const limited = scheduleFeedRead(now, current, { kind: "rateLimited", retryAfterMs: 0 });
      expect(limited.nextAllowedAtMs).toBe(now + minutes * MINUTE_MS);
      now = limited.nextAllowedAtMs;
      const idle = scheduleFeedRead(now, limited.state, { kind: "idle" });
      current = scheduleFeedRead(now, idle.state, { kind: "failed" }).state;
    }
    expect(current.consecutiveRateLimits).toBe(6);
  });

  it.each(["ok", "missing"] as const)("resets the backoff after an upstream %s", (kind) => {
    const recovered = scheduleFeedRead(START, state({ consecutiveRateLimits: 4 }), { kind });
    expect(recovered.state.consecutiveRateLimits).toBe(0);
    const next = scheduleFeedRead(START + MINUTE_MS, recovered.state, {
      kind: "rateLimited",
      retryAfterMs: 0,
    });
    expect(next.state.blockedUntilMs).toBe(START + 6 * MINUTE_MS);
  });

  it.each([
    { label: "missing Retry-After", retryAfterMs: 0, waitMs: 5 * MINUTE_MS },
    { label: "short Retry-After", retryAfterMs: 1_000, waitMs: 5 * MINUTE_MS },
    { label: "negative Retry-After", retryAfterMs: -5_000, waitMs: 5 * MINUTE_MS },
    { label: "NaN Retry-After", retryAfterMs: Number.NaN, waitMs: 5 * MINUTE_MS },
    { label: "normal Retry-After", retryAfterMs: 120 * MINUTE_MS, waitMs: 120 * MINUTE_MS },
    {
      label: "over-cap Retry-After",
      retryAfterMs: 9_999_999_000,
      waitMs: FEED_MAX_RETRY_AFTER_MS,
    },
  ])("clamps rate-limit pause for $label", ({ retryAfterMs, waitMs }) => {
    const limited = scheduleFeedRead(START, state(), { kind: "rateLimited", retryAfterMs });
    expect(limited.state.blockedUntilMs).toBe(START + waitMs);
    expect(limited.nextAllowedAtMs).toBe(START + waitMs);
    expect(limited.delayMs).toBe(FEED_MAX_SLEEP_MS);
  });

  it("never shortens an existing longer block", () => {
    const longer = START + 180 * MINUTE_MS;
    const limited = scheduleFeedRead(START, state({ blockedUntilMs: longer }), {
      kind: "rateLimited",
      retryAfterMs: 0,
    });
    expect(limited.state.blockedUntilMs).toBe(longer);
    expect(limited.nextAllowedAtMs).toBe(longer);
  });

  it("backs off exponentially on failures and defers to active blocks without counting failures", () => {
    let current = state();
    const waits: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const next = scheduleFeedRead(START, current, { kind: "failed" });
      waits.push(next.delayMs);
      current = next.state;
    }
    expect(waits).toEqual([12_000, 24_000, 48_000, 96_000, 192_000, 300_000]);

    const blocked = scheduleFeedRead(
      START,
      state({ blockedUntilMs: START + 3 * MINUTE_MS, failures: 2 }),
      { kind: "failed" },
    );
    expect(blocked.state.failures).toBe(2);
    expect(blocked.delayMs).toBe(FEED_MAX_SLEEP_MS);
    expect(blocked.nextAllowedAtMs).toBe(START + 3 * MINUTE_MS);
  });

  it("handles missing before any starting sequence is known", () => {
    const next = scheduleFeedRead(START, state({ next: null, head: 0 }), { kind: "missing" });
    expect(next.state.next).toBeNull();
    expect(next.state.misses).toBe(1);
    expect(next.state.missesMs).toEqual([START]);
    expect(next.delayMs).toBe(FEED_AFTER_MISS_MS);
  });
});
