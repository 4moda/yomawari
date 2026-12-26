import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { CollectFeed } from "./collect-feed.usecase";
import {
  UnreadableFeedGeneration,
  type FeedCheckpoint,
  type FeedGenerations,
  type ScheduledFeedState,
} from "./feed-publication.port";
import type { FeedReadBudgetState } from "./feed-read-budget.port";
import type { FeedFile, FeedPosition } from "./killmail-feed.port";
import type { LatestKillmails, NamedKillmail } from "./killmail-files.port";
import { PrepareKillmailFiles } from "./prepare-killmail-files.usecase";

const start = Date.parse("2026-01-01T00:00:00Z");
const nobody = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

function file(sequence: number, publishedMs = start): FeedFile {
  const kill = createKillmail({
    id: sequence,
    sequence,
    systemId: toSystemId(30_000_142),
    occurredAt: new Date(publishedMs),
    totalValue: 1,
    victim: nobody,
    attackers: [],
  });
  return { kill, publishedMs, sequence };
}

/** Holds only what a run asks for; the kills are listed by ID in `latest`. */
function memoryState(historyDue: boolean): ScheduledFeedState {
  let position: FeedPosition | null = null;
  let askedMs = 0;
  const missesMs: number[] = [];
  const kills: NamedKillmail[] = [];
  return {
    position: () => position,
    recentKills: () => [],
    commit: (next, _clear, _added, _cutoff, files) => {
      position = next;
      if (files?.current) kills.push(files.current);
      return files?.current;
    },
    filesDue: () => historyDue,
    historyWrittenSince: () => (historyDue ? [30_000_142] : []),
    blockedUntilMs: () => 0,
    block: () => undefined,
    sequenceAskedMs: () => askedMs,
    markSequenceAsked: (atMs) => {
      askedMs = atMs;
    },
    addMiss: (atMs) => {
      missesMs.push(atMs);
    },
    missesSince: (sinceMs) => missesMs.filter((at) => at > sinceMs),
    latestKillmails: () =>
      kills.length > 0 || historyDue
        ? ({ lastCursor: kills.length, killmails: kills } as unknown as LatestKillmails)
        : null,
    systemKillmails: () => null,
  };
}

function scenario({
  checkpoint = null,
  budget = null,
  historyDue = false,
}: {
  checkpoint?: FeedCheckpoint | null;
  budget?: FeedReadBudgetState | null;
  historyDue?: boolean;
} = {}) {
  let saved = checkpoint;
  let savedBudget = budget;
  let staged = 0;
  /** What reached the outside, in order. */
  const done: string[] = [];
  const note = (text: string) =>
    vi.fn(() => {
      done.push(text);
      return Promise.resolve();
    });
  const generations = {
    takeState: vi.fn(() => Promise.resolve(memoryState(historyDue))),
    newState: vi.fn(() => Promise.resolve(memoryState(historyDue))),
    stage: vi.fn<FeedGenerations<ScheduledFeedState>["stage"]>(() => {
      staged += 1;
      return Promise.resolve(`generation-${String(staged)}`);
    }),
    close: vi.fn(),
    verifyCheckpoint: () => Promise.resolve(),
    publishHistory: note("history"),
    publishLatest: note("latest"),
    readNotification: () => Promise.resolve("saved notification"),
  };
  const source = {
    readSequence: vi.fn(() => {
      done.push("read");
      return Promise.resolve(100);
    }),
    /** 100 is new, 99 was published 10 minutes before, and there is no other file. */
    readFile: vi.fn((sequence: number): Promise<FeedFile> => {
      done.push("read");
      if (sequence === 100) return Promise.resolve(file(100));
      return Promise.resolve(sequence === 99 ? file(99, start - 600_000) : "missing");
    }),
  };
  const compose = vi.fn((kills: readonly NamedKillmail[], replay: boolean) => {
    const id = `${replay ? "replay" : "new"} ${kills.map((k) => k.killmail.id).join()}`;
    return { id, body: id };
  });
  const load = vi.fn(() => Promise.resolve(saved));
  const collect = new CollectFeed({
    checkpoints: {
      load,
      compareAndSet: (_expected, replacement) => {
        saved = replacement;
        return Promise.resolve(true);
      },
    },
    generations,
    notifications: { compose, publish: note("notification") },
    budget: {
      load: () => Promise.resolve(savedBudget),
      save: (next) => {
        savedBudget = next;
        return Promise.resolve();
      },
    },
    source,
    prepare: new PrepareKillmailFiles(
      { resolveNames: () => Promise.resolve(new Map()) },
      { knownTickers: () => new Map(), loadTickers: () => Promise.resolve(new Map()) },
      new Map(),
    ),
    breakMs: 180_000,
  });
  const run = async (remainingMs = 55_000) => {
    const began = Date.now();
    const outcome = collect
      .execute({ remainingMs: () => remainingMs - (Date.now() - began) })
      .catch((error: unknown) => ({ error }));
    await vi.advanceTimersByTimeAsync(60_000);
    return outcome;
  };
  return { run, load, generations, source, compose, done, checkpoint: () => saved };
}

const pending: FeedCheckpoint = {
  revision: 4,
  generation: "old",
  pending: {
    id: "accepted",
    historyFiles: 1,
    historyWritten: 0,
    latest: true,
    latestWritten: false,
    notification: true,
  },
};
const blocked: FeedReadBudgetState = {
  lastRequestMs: start,
  sequenceAskedMs: start,
  missesMs: [],
  blockedUntilMs: start + 600_000,
  consecutiveRateLimits: 1,
};

beforeEach(() => {
  vi.useFakeTimers({ now: start });
  for (const level of ["info", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("an unfinished publication", () => {
  it("is not even looked up when the run has no time for one step", async () => {
    const f = scenario({ checkpoint: pending });
    expect(await f.run(11_999)).toEqual({ status: "pending" });
    expect(f.load).not.toHaveBeenCalled();
  });

  it("is finished before the first upstream read", async () => {
    const f = scenario({ checkpoint: pending });
    await f.run();
    expect(f.done.slice(0, 4)).toEqual(["history", "latest", "notification", "read"]);
    expect(f.generations.takeState).toHaveBeenCalledWith("accepted");
  });

  it("stops the run without an upstream read while it cannot be finished", async () => {
    const f = scenario({ checkpoint: pending });
    f.generations.publishLatest.mockRejectedValue(new Error("latest failed"));
    expect(await f.run()).toEqual({ error: new Error("latest failed") });
    expect(f.done).toEqual(["history"]);
    expect(f.checkpoint()).toMatchObject({ generation: "old", pending: { id: "accepted" } });
  });

  it("is dropped when its files cannot be read, and the run starts from a new state", async () => {
    const f = scenario({ checkpoint: pending });
    f.generations.publishHistory.mockRejectedValue(new UnreadableFeedGeneration("accepted"));
    expect(await f.run()).toMatchObject({ status: "collected" });
    expect(f.generations.takeState).not.toHaveBeenCalled();
    expect(f.generations.newState).toHaveBeenCalledOnce();
  });
});

describe("a run that may not read", () => {
  it("publishes nothing and says when to try again", async () => {
    const f = scenario({ budget: blocked });
    expect(await f.run()).toEqual({ status: "deferred", retryAt: blocked.blockedUntilMs });
    expect(f.source.readSequence).not.toHaveBeenCalled();
    expect(f.generations.stage).not.toHaveBeenCalled();
  });

  it("still publishes the hourly history when that is due", async () => {
    const f = scenario({ budget: blocked, historyDue: true });
    expect(await f.run()).toEqual({ status: "deferred", retryAt: blocked.blockedUntilMs });
    expect(f.done).toEqual(["history", "latest"]);
    expect(f.checkpoint()).toMatchObject({ generation: "generation-1", pending: null });
  });

  it("does not begin when the time is only enough to publish", async () => {
    const f = scenario();
    expect(await f.run(30_000)).toEqual({ status: "deferred" });
    expect(f.source.readSequence).not.toHaveBeenCalled();
  });
});

describe("a run that reads", () => {
  it("announces new kills apart from older ones", async () => {
    const f = scenario();
    expect(await f.run()).toMatchObject({ status: "collected" });
    expect(f.compose.mock.results.map(({ value }) => (value as { id: string }).id)).toEqual([
      "new 100",
      "replay 99",
    ]);
    expect(f.generations.stage.mock.calls[0]?.[1].notifications).toEqual(["new 100", "replay 99"]);
  });

  it("publishes what it read before a failure, and then fails", async () => {
    const f = scenario();
    f.source.readFile.mockResolvedValueOnce(file(100)).mockRejectedValueOnce(new Error("lost"));
    expect(await f.run()).toEqual({ error: new Error("lost") });
    expect(f.done.slice(-2)).toEqual(["latest", "notification"]);
    expect(f.checkpoint()).toMatchObject({ generation: "generation-1", pending: null });
  });

  it("does not settle the generation when publishing fails", async () => {
    const f = scenario();
    f.generations.publishLatest.mockRejectedValue(new Error("latest failed"));
    expect(await f.run()).toEqual({ error: new Error("latest failed") });
    expect(f.done).not.toContain("notification");
    expect(f.checkpoint()).toMatchObject({ generation: null, pending: { id: "generation-1" } });
  });
});
