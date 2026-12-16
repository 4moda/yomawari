import { describe, expect, it, vi } from "vitest";
import type { FeedState } from "./killmail-feed.port";
import { RunKillmailFeed } from "./run-killmail-feed.usecase";

describe("RunKillmailFeed", () => {
  it("keeps the HTTP read side idle during a saved block", async () => {
    const now = 10_000_000;
    const state: FeedState = {
      position: () => null,
      recentKills: () => [],
      commit: vi.fn(),
      blockedUntilMs: () => now + 30_000,
      block: vi.fn(),
      sequenceAskedMs: () => 0,
      markSequenceAsked: vi.fn(),
      addMiss: vi.fn(),
      missesSince: () => [],
    };
    const source = { readSequence: vi.fn(), readFile: vi.fn() };
    const events = { publish: vi.fn() };
    const feed = new RunKillmailFeed(source, state, events, () => new Date(now));

    await expect(feed.run()).resolves.toBe(30_000);
    expect(feed.blockedUntil()).toEqual(new Date(now + 30_000));
    expect(source.readSequence).not.toHaveBeenCalled();
    expect(source.readFile).not.toHaveBeenCalled();
    expect(events.publish).not.toHaveBeenCalled();
  });
});
