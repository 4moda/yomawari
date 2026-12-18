import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { describe, expect, it, vi } from "vitest";
import type { FeedState } from "./killmail-feed.port";
import { PrepareKillmailFiles } from "./prepare-killmail-files.usecase";
import { FEED_RETENTION_MS, RunKillmailFeed } from "./run-killmail-feed.usecase";

function feedState(commit: FeedState["commit"], blockedUntilMs = () => 0): FeedState {
  return {
    position: () => null,
    recentKills: () => [],
    commit,
    filesDue: () => true,
    latestKillmails: () => null,
    systemKillmails: () => null,
    blockedUntilMs,
    block: vi.fn(),
    sequenceAskedMs: () => 0,
    markSequenceAsked: vi.fn(),
    addMiss: vi.fn(),
    missesSince: () => [],
  };
}

describe("RunKillmailFeed", () => {
  it("keeps the HTTP read side idle during a saved block", async () => {
    const now = 10_000_000;
    const commit = vi.fn();
    const state = feedState(commit, () => now + 30_000);
    const source = { readSequence: vi.fn(), readFile: vi.fn() };
    const events = { publish: vi.fn() };
    const prepare = new PrepareKillmailFiles(
      { resolveNames: vi.fn() },
      { knownTickers: vi.fn(), loadTickers: vi.fn() },
      { resolveShipGroups: vi.fn() },
    );
    const feed = new RunKillmailFeed(source, state, events, () => new Date(now), prepare);

    await expect(feed.run()).resolves.toBe(30_000);
    expect(feed.blockedUntil()).toEqual(new Date(now + 30_000));
    expect(source.readSequence).not.toHaveBeenCalled();
    expect(source.readFile).not.toHaveBeenCalled();
    expect(events.publish).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledWith(expect.anything(), false, null, expect.any(Number), {
      nowMs: now,
      entries: [],
    });
  });

  it.each([
    { delay: 1, keep: true },
    { delay: 2, keep: false },
  ])(
    "uses the time after name lookup for the legacy retention boundary ($delay ms)",
    async ({ delay, keep }) => {
      let now = 10_000_000;
      const commit = vi.fn<FeedState["commit"]>((_position, _clear, _added, _cutoff, files) => {
        if (files?.current === undefined) return undefined;
        return { ...files.current, killmail: { ...files.current.killmail, cursor: 8 } };
      });
      const events = { publish: vi.fn() };
      const prepare = new PrepareKillmailFiles(
        {
          resolveNames: async () => {
            await Promise.resolve();
            now += delay;
            return new Map();
          },
        },
        { knownTickers: vi.fn(), loadTickers: vi.fn().mockResolvedValue(new Map()) },
        { resolveShipGroups: vi.fn().mockResolvedValue(new Map()) },
      );
      const source = { readSequence: vi.fn().mockResolvedValue(7), readFile: vi.fn() };
      const feed = new RunKillmailFeed(
        source,
        feedState(commit),
        events,
        () => new Date(now),
        prepare,
      );
      now += await feed.step();

      const publishedMs = now - FEED_RETENTION_MS + 1;
      const kill = createKillmail({
        id: 42,
        sequence: 7,
        occurredAt: new Date(publishedMs),
        systemId: 30000142,
        victim: {
          characterId: 90000001,
          corporationId: null,
          allianceId: null,
          shipTypeId: null,
          shipGroupId: null,
        },
        attackers: [],
        totalValue: 1,
      });
      const file = { kill, sequence: 7, publishedMs };
      source.readFile.mockResolvedValueOnce(file);
      await feed.step();

      const [position, clear, saved, cutoff, files] = commit.mock.lastCall ?? [];
      expect(position?.next).toBe(8);
      expect(clear).toBe(false);
      expect(saved).toEqual(keep ? file : null);
      expect(cutoff).toBe(now - FEED_RETENTION_MS);
      expect(files).toMatchObject({
        nowMs: now,
        entries: [],
        current: { killmail: { id: 42, sequence: 7 } },
      });
      await expect(feed.fetchRecentKills(new Date(0))).resolves.toEqual(keep ? [kill] : []);
      if (keep) {
        expect(events.publish).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ killmail: kill, observedAt: new Date(now) }),
          file,
          expect.anything(),
          true,
        );
        expect(events.publish.mock.lastCall?.[2]).toMatchObject({
          killmail: { sequence: 7, cursor: 8 },
        });
      } else {
        expect(events.publish).not.toHaveBeenCalled();
      }
    },
  );
});
