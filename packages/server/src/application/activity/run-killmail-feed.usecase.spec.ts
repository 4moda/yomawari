import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { describe, expect, it, vi } from "vitest";
import { FeedSourceError, type FeedPosition, type FeedState } from "./killmail-feed.port";
import { PrepareKillmailFiles } from "./prepare-killmail-files.usecase";
import {
  FEED_BLOCKED_WAIT_MS,
  FEED_REQUEST_GAP_MS,
  FEED_RETENTION_MS,
  FEED_SEQUENCE_GAP_MS,
  RunKillmailFeed,
} from "./run-killmail-feed.usecase";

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

  it.each([
    { name: "a 7-minute break spans a 5-minute schedule", breakMs: 7 * 60_000, broken: false },
    { name: "the default breaks after 3 minutes", breakMs: undefined, broken: true },
  ])("$name", async ({ breakMs, broken }) => {
    let now = 10_000_000;
    let saved: FeedPosition | null = null;
    const state: FeedState = {
      ...feedState((position) => {
        saved = position;
        return undefined;
      }),
      position: () => saved,
    };
    const prepare = new PrepareKillmailFiles(
      { resolveNames: vi.fn().mockResolvedValue(new Map()) },
      { knownTickers: vi.fn(), loadTickers: vi.fn().mockResolvedValue(new Map()) },
      { resolveShipGroups: vi.fn().mockResolvedValue(new Map()) },
    );
    const file = (sequence: number, publishedMs: number) => ({
      sequence,
      publishedMs,
      kill: createKillmail({
        id: sequence,
        sequence,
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
      }),
    });
    const source = {
      readSequence: vi.fn().mockResolvedValue(100),
      readFile: vi.fn().mockResolvedValue("missing" as const),
    };
    const reader = () =>
      new RunKillmailFeed(
        source,
        state,
        { publish: vi.fn() },
        () => new Date(now),
        prepare,
        breakMs,
      );
    const position = () => saved;

    // First run: sequence.json, one new file, then the tip.
    const first = reader();
    now += await first.step();
    source.readFile.mockResolvedValueOnce(file(100, now));
    now += await first.step();
    await first.step();
    const caughtUpUntilMs = position()?.files?.caughtUpUntilMs ?? 0;

    // Next run, 5 minutes later: the first file read is already older than 2 minutes.
    now += 5 * 60_000;
    expect(caughtUpUntilMs >= now).toBe(!broken);
    source.readFile.mockResolvedValueOnce(file(101, now - 3 * 60_000));
    // Newer files exist: sequence.json is checked first, then file 101 is read.
    source.readSequence.mockResolvedValueOnce(103);
    const next = reader();
    now += await next.step();
    await next.step();
    expect(source.readFile).toHaveBeenLastCalledWith(101);
    expect(position()?.catchingUp).toBe(broken);
    expect((position()?.files?.caughtUpUntilMs ?? 0) >= now + 5 * 60_000).toBe(!broken);
  });

  it("does not ask sequence.json when saving the pre-request reservation fails", async () => {
    const now = 10_000_000;
    const state = feedState(vi.fn());
    vi.spyOn(state, "markSequenceAsked").mockImplementationOnce(() => {
      throw new Error("cannot write reservation");
    });
    const source = { readSequence: vi.fn(), readFile: vi.fn() };
    const feed = new RunKillmailFeed(source, state, { publish: vi.fn() }, () => new Date(now));

    await expect(feed.step()).rejects.toThrow("cannot write reservation");
    expect(source.readSequence).not.toHaveBeenCalled();
  });

  it("preserves a persisted rate-limit deadline across restart and holds it in memory if saving fails", async () => {
    const now = 10_000_000;
    let blockedUntil = 0;
    const state: FeedState = {
      ...feedState(vi.fn(), () => blockedUntil),
      block: vi.fn((untilMs: number) => {
        blockedUntil = untilMs;
      }),
    };
    const source = {
      readSequence: vi.fn().mockRejectedValueOnce(new FeedSourceError("blocked", "rateLimited", 0)),
      readFile: vi.fn(),
    };
    const feed = new RunKillmailFeed(source, state, { publish: vi.fn() }, () => new Date(now));

    await expect(feed.step()).rejects.toMatchObject({ kind: "rateLimited" });
    expect(blockedUntil).toBe(now + FEED_BLOCKED_WAIT_MS);

    const restarted = new RunKillmailFeed(source, state, { publish: vi.fn() }, () => new Date(now));
    expect(restarted.blockedUntil()).toEqual(new Date(now + FEED_BLOCKED_WAIT_MS));
    await expect(restarted.step()).resolves.toBe(60_000);
    expect(source.readSequence).toHaveBeenCalledTimes(1);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const unsavedState: FeedState = {
      ...feedState(vi.fn()),
      block: vi.fn(() => {
        throw new Error("disk full");
      }),
    };
    const unsavedSource = {
      readSequence: vi
        .fn()
        .mockRejectedValueOnce(new FeedSourceError("blocked", "rateLimited", 9_999_999_000)),
      readFile: vi.fn(),
    };
    const unsavedFeed = new RunKillmailFeed(
      unsavedSource,
      unsavedState,
      { publish: vi.fn() },
      () => new Date(now),
    );
    await expect(unsavedFeed.step()).rejects.toMatchObject({ kind: "rateLimited" });
    expect(unsavedFeed.blockedUntil()).toEqual(new Date(now + 24 * 60 * 60 * 1000));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("disk full"));
    warn.mockRestore();
  });

  it("keeps the sequence cooldown after a response-save failure across restart", async () => {
    let now = 10_000_000;
    let savedPosition: FeedPosition | null = null;
    let sequenceAskedMs = 0;
    const state: FeedState = {
      ...feedState(
        vi.fn<(position: FeedPosition) => undefined>((position) => {
          savedPosition = position;
          return undefined;
        }),
      ),
      position: () => savedPosition,
      sequenceAskedMs: () => sequenceAskedMs,
      markSequenceAsked: (atMs) => {
        sequenceAskedMs = atMs;
      },
    };
    const source = {
      readSequence: vi.fn().mockResolvedValue(100),
      readFile: vi.fn().mockResolvedValue("missing" as const),
    };
    const feed = new RunKillmailFeed(source, state, { publish: vi.fn() }, () => new Date(now));
    // Step 1: initial sequence.json; step 2: missing 100 schedules checkHead.
    now += await feed.step();
    now += FEED_SEQUENCE_GAP_MS;
    now += await feed.step();
    expect(source.readSequence).toHaveBeenCalledTimes(1);

    // Step 3: sequence.json reservation succeeds, then cursor commit fails.
    vi.spyOn(state, "commit").mockImplementationOnce(() => {
      throw new Error("commit failed");
    });
    await expect(feed.step()).rejects.toThrow("commit failed");
    expect(sequenceAskedMs).toBe(now);
    expect(source.readSequence).toHaveBeenCalledTimes(2);

    // Restart sees checkHead=true, respects sequence cooldown, and backfills instead.
    const restarted = new RunKillmailFeed(source, state, { publish: vi.fn() }, () => new Date(now));
    await expect(restarted.step()).resolves.toBe(FEED_REQUEST_GAP_MS);
    expect(source.readSequence).toHaveBeenCalledTimes(2);
    expect(source.readFile).toHaveBeenLastCalledWith(99);
  });
});
