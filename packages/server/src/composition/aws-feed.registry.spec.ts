import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { R2z2StateRepository } from "../infrastructure/activity/r2z2-state.repository";
import { createAwsFeedTick } from "./aws-feed.registry";

const start = Date.parse("2026-01-01T00:00:00Z");

describe("AWS Feed tick", () => {
  let state: R2z2StateRepository;
  const publish = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ now: start });
    state = new R2z2StateRepository(":memory:");
    publish.mockClear();
  });

  afterEach(() => {
    state.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function context(budget: number) {
    return { getRemainingTimeInMillis: () => budget - (Date.now() - start) };
  }

  it("does not ask upstream if the invocation is near its deadline", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await createAwsFeedTick(state, { publish })(context(15_000));
    expect(fetch).not.toHaveBeenCalled();
    expect(state.position()).toBeNull();
  });

  it("uses the shared reader's cursor and request spacing, without sleeping past its budget", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ sequence: 12 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    const tick = createAwsFeedTick(state, { publish })(context(16_000));
    await vi.advanceTimersByTimeAsync(499);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await tick;
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://r2z2.zkillboard.com/ephemeral/sequence.json",
      "https://r2z2.zkillboard.com/ephemeral/12.json",
    ]);
    expect(state.position()?.next).toBe(12);
    expect(state.missesSince(start)).toEqual([start + 500]);
    expect(publish).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a fresh invocation honors a saved 429 block without a read or a prolonged sleep", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    await expect(createAwsFeedTick(state, { publish })(context(55_000))).rejects.toThrow("blocked");
    expect(state.blockedUntilMs()).toBe(start + 60 * 60 * 1000);
    await createAwsFeedTick(state, { publish })(context(55_000));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });
});
