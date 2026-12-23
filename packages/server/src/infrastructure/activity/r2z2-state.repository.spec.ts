import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import {
  FeedSourceError,
  type FeedEvents,
  type FeedPosition,
} from "../../application/activity/killmail-feed.port";
import {
  FEED_ENRICHMENT_WAIT_MS,
  PrepareKillmailFiles,
} from "../../application/activity/prepare-killmail-files.usecase";
import { RunKillmailFeed } from "../../application/activity/run-killmail-feed.usecase";
import {
  HISTORY_INTERVAL_MS,
  HISTORY_KILLS,
  type NamedKillmail,
} from "../../application/activity/killmail-files.port";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { EsiNamesClient } from "./esi-names.client";
import { R2z2StateRepository } from "./r2z2-state.repository";

const folder = mkdtempSync(join(tmpdir(), "yomawari-r2z2-"));
const firstWrite = HISTORY_INTERVAL_MS * 5;
const systemId = toSystemId(30_000_001);

function legacyPosition(lastSequence: number): FeedPosition {
  return {
    next: lastSequence + 1,
    older: null,
    olderGaps: 0,
    head: lastSequence,
    oldestMs: 1000,
    lastAnswerMs: firstWrite,
    lastAskMs: firstWrite,
    catchingUp: false,
    tipRetryAtMs: 0,
    misses: 0,
    skipped: 0,
  };
}

function filePosition(lastSequence: number): FeedPosition {
  return {
    ...legacyPosition(lastSequence),
    files: {
      collectingSinceMs: 1000,
      sinceMs: 1000,
      oldestMs: 1000,
      latestForwardMs: 1000,
      forwardGapFromMs: null,
      backfillGapToMs: null,
      gaps: [],
      lastSequence,
      caughtUpUntilMs: firstWrite + 1000,
    },
  };
}

function entry(id: number, sequence: number, publishedMs = 0): NamedKillmail {
  return {
    killmail: {
      id,
      sequence,
      systemId,
      totalValue: 100,
      occurredAt: new Date(id * 1000).toISOString(),
      publishedAt: new Date(publishedMs).toISOString(),
      victim: {
        characterId: null,
        corporationId: 7,
        allianceId: null,
        shipTypeId: 8,
        shipGroupId: 9,
      },
      attackers: [],
    },
    names: { 7: "Corporation", 8: "Ship" },
    tickers: { 7: "CORP" },
  };
}

it("reopens the SQLite database and extends the previous rate-limit backoff", async () => {
  const path = join(folder, "rate-limit.sqlite");
  let now = firstWrite;
  const source = {
    readSequence: vi.fn().mockRejectedValue(new FeedSourceError("blocked", "rateLimited")),
    readFile: vi.fn(),
  };
  for (const minutes of [5, 10]) {
    const state = new R2z2StateRepository(path);
    try {
      const reader = new RunKillmailFeed(source, state, { publish: vi.fn() }, () => new Date(now));
      await expect(reader.step()).rejects.toMatchObject({ kind: "rateLimited" });
      now += minutes * 60_000;
      expect(reader.blockedUntil()).toBeNull();
      expect(state.blockedUntilMs()).toBe(now);
    } finally {
      state.close();
    }
  }
});

describe("killmail files", () => {
  it("imports only proven envelope numbers, including when the legacy rows have expired", async () => {
    const state = new R2z2StateRepository(":memory:");
    state.savePosition(legacyPosition(40));
    const { sequence, ...kill } = entry(1, 40).killmail;
    state.keepKill(kill.id, firstWrite, JSON.stringify({ kill, sequence }));
    state.keepKill(2, firstWrite, JSON.stringify({ kill: { ...kill, id: 2 } }));
    const now = firstWrite + HISTORY_INTERVAL_MS * 3;
    state.block(now + 1000);
    const prepare = new PrepareKillmailFiles(
      { resolveNames: () => Promise.resolve(new Map()) },
      { knownTickers: () => new Map(), loadTickers: () => Promise.resolve(new Map()) },
      new Map(),
    );
    const feed = new RunKillmailFeed(
      {
        readSequence: () => Promise.reject(new Error("blocked")),
        readFile: () => Promise.reject(new Error("blocked")),
      },
      state,
      { publish: () => undefined },
      () => new Date(now),
      prepare,
    );
    await expect(feed.run()).resolves.toBe(1000);
    expect(feed.latestKillmails(now)).toMatchObject({
      lastSequence: 40,
      killmails: [{ id: 1, sequence: 40, addedAt: new Date(now).toISOString() }],
    });
    state.close();
  });

  it("copies all rows once, trims strictly by addedAt, and survives a reset and restart", () => {
    const path = join(folder, "files.sqlite");
    const state = new R2z2StateRepository(path);
    const commit = (nowMs: number, entries: NamedKillmail[] = []) => {
      state.commit(filePosition(50), true, null, 0, { nowMs, entries });
    };
    commit(firstWrite, [entry(1, 14), entry(2, 22)]);
    commit(firstWrite + 1, [entry(1, 12), entry(2, 50)]);
    expect(state.systemKillmails(systemId)).toBeNull();
    commit(firstWrite + HISTORY_INTERVAL_MS);
    expect(
      state.latestKillmails(firstWrite + HISTORY_INTERVAL_MS)?.killmails.map(({ id }) => id),
    ).toEqual([2, 1]);
    expect(state.systemKillmails(systemId)).toMatchObject({
      updatedAt: new Date(firstWrite + HISTORY_INTERVAL_MS).toISOString(),
      killmails: [
        { ...entry(2, 50).killmail, cursor: 53 },
        { ...entry(1, 14).killmail, cursor: 51 },
      ],
      names: entry(1, 14).names,
      tickers: entry(1, 14).tickers,
    });
    commit(firstWrite + HISTORY_INTERVAL_MS * 2, [entry(1, 14), entry(2, 49)]);
    expect(state.latestKillmails(firstWrite + HISTORY_INTERVAL_MS * 2)).toMatchObject({
      lastSequence: 50,
      killmails: [],
    });
    const history = state.systemKillmails(systemId);
    state.close();
    const reopened = new R2z2StateRepository(path);
    expect(reopened.systemKillmails(systemId)).toEqual(history);
    expect(reopened.latestKillmails(firstWrite + HISTORY_INTERVAL_MS * 2)?.lastSequence).toBe(50);
    reopened.close();
  });

  it("commits and broadcasts a live kill without waiting for a stalled optional lookup", async () => {
    vi.useFakeTimers();
    const now = firstWrite + 1000;
    vi.setSystemTime(now);
    const state = new R2z2StateRepository(":memory:");
    state.savePosition(filePosition(10));
    const { occurredAt, ...item } = entry(42, 11, now).killmail;
    const kill = createKillmail({
      ...item,
      occurredAt: new Date(occurredAt),
      victim: { ...item.victim, shipGroupId: null },
      attackers: [{ ...item.victim, shipTypeId: 18, shipGroupId: null }],
    });
    const file = { kill, sequence: 11, publishedMs: now };
    const aborted = vi.fn();
    const fetchFn = vi.fn<typeof fetch>((_url, init) => {
      if (init?.body === "[7]")
        return Promise.resolve(Response.json([{ id: 7, name: "Corporation" }]));
      return new Promise((resolve, reject) => {
        const late = setTimeout(() => {
          resolve(Response.json([{ id: 8, name: "Ship" }]));
        }, 30_000);
        init?.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(late);
            aborted();
            reject(new Error("lookup cancelled"));
          },
          { once: true },
        );
      });
    });
    // One name is already known; asking for the others stalls.
    const names = new EsiNamesClient(fetchFn);
    await names.resolveNames([7]);
    const snapshots: ReturnType<R2z2StateRepository["latestKillmails"]>[] = [];
    const publish = vi.fn<FeedEvents["publish"]>(() => {
      snapshots.push(state.latestKillmails(Date.now()));
    });
    const feed = new RunKillmailFeed(
      { readSequence: () => Promise.resolve(11), readFile: () => Promise.resolve(file) },
      state,
      { publish },
      () => new Date(),
      new PrepareKillmailFiles(
        names,
        {
          knownTickers: () => new Map(),
          loadTickers: () => Promise.resolve(new Map([[7, "CORP"]])),
        },
        new Map([[8, 9]]),
      ),
    );
    const cycle = feed.step();
    try {
      await vi.advanceTimersByTimeAsync(FEED_ENRICHMENT_WAIT_MS - 1);
      expect(publish).not.toHaveBeenCalled();
      expect(state.position()?.next).toBe(11);
      await vi.advanceTimersByTimeAsync(1);
      expect(publish).toHaveBeenCalledTimes(1);
      await cycle;

      const named = publish.mock.lastCall?.[2];
      expect(aborted).toHaveBeenCalledOnce();
      expect(state.position()?.next).toBe(12);
      expect(named).toMatchObject({
        killmail: {
          id: 42,
          sequence: 11,
          victim: { shipTypeId: 8, shipGroupId: 9 },
          attackers: [{ shipTypeId: 18, shipGroupId: null }],
        },
        names: { 7: "Corporation" },
        tickers: { 7: "CORP" },
      });
      expect(publish.mock.lastCall?.[3]).toBe(false);
      expect(named?.killmail.cursor).toEqual(expect.any(Number));
      expect(snapshots[0]?.lastCursor).toBe(named?.killmail.cursor);
      expect(snapshots[0]?.killmails).toMatchObject([named?.killmail]);
    } finally {
      await vi.advanceTimersByTimeAsync(30_000);
      await cycle;
      state.close();
      vi.useRealTimers();
    }
  });

  it("keeps the newest 100 by occurrence, with a single highest sequence per kill", () => {
    const state = new R2z2StateRepository(":memory:");
    const entries = Array.from({ length: HISTORY_KILLS + 1 }, (_, i) => entry(i + 1, i + 1));
    state.commit(filePosition(250), false, null, 0, { nowMs: firstWrite, entries });
    state.commit(filePosition(250), false, null, 0, {
      nowMs: firstWrite + HISTORY_INTERVAL_MS,
      entries: [entry(4, 250)],
    });
    const kills = state.systemKillmails(systemId)?.killmails;
    expect(kills).toHaveLength(100);
    expect(kills?.[0]?.id).toBe(101);
    expect(kills?.at(-1)?.id).toBe(2);
    expect(kills?.filter(({ id }) => id === 4)).toEqual([
      { ...entry(4, 250).killmail, cursor: 352 },
    ]);
    state.close();
  });

  it("survives an actual upstream reset starting from a v1 database without cursors", async () => {
    const path = join(folder, "old-v1-cursor.sqlite");
    let state = new R2z2StateRepository(path);
    state.savePosition({ ...filePosition(10_000), checkHead: true });
    const previous = entry(1, 10_000, firstWrite - 1000);
    const db = new DatabaseSync(path);
    db.prepare("INSERT INTO value (name, value) VALUES (?, ?)").run(
      "latestWritten",
      String(firstWrite),
    );
    db.prepare("INSERT INTO latest_kill VALUES (?, ?, ?, ?, ?, ?)").run(
      1,
      10_000,
      systemId,
      1000,
      firstWrite,
      JSON.stringify(previous),
    );
    db.close();
    expect(state.latestKillmails(firstWrite)).not.toHaveProperty("lastCursor");

    let now = firstWrite + 1000;
    const readFile = vi.fn((sequence: number) => {
      if (sequence !== 100 && sequence !== 99) return Promise.resolve("missing" as const);
      const id = sequence === 100 ? 1 : 2;
      const publishedMs = now - 1000;
      const { occurredAt, ...item } = entry(id, sequence, publishedMs).killmail;
      return Promise.resolve({
        kill: createKillmail({ ...item, occurredAt: new Date(occurredAt) }),
        sequence,
        publishedMs,
      });
    });
    const publish = vi.fn<FeedEvents["publish"]>();
    const boot = () =>
      new RunKillmailFeed(
        { readSequence: () => Promise.resolve(100), readFile },
        state,
        { publish },
        () => new Date(now),
        new PrepareKillmailFiles(
          { resolveNames: () => Promise.resolve(new Map()) },
          { knownTickers: () => new Map(), loadTickers: () => Promise.resolve(new Map()) },
          new Map(),
        ),
      );
    let feed = boot();
    now += await feed.step();
    expect(state.position()?.next).toBe(100);
    expect(publish).not.toHaveBeenCalled();
    now += await feed.step();
    expect(state.latestKillmails(now)).toMatchObject({
      lastSequence: 10_000,
      lastCursor: 10_001,
      killmails: [{ id: 1, sequence: 100, cursor: 10_001 }],
    });
    expect(publish.mock.lastCall?.[2]).toMatchObject({
      killmail: { id: 1, sequence: 100, cursor: 10_001 },
    });
    expect(publish.mock.lastCall?.[3]).toBe(false);

    state.close();
    state = new R2z2StateRepository(path);
    feed = boot();
    now += await feed.step(); // 101 is not yet available; fill in the back of the source.
    now += await feed.step(); // the previously unseen source record 99
    expect(readFile.mock.calls.map(([sequence]) => sequence)).toEqual([100, 101, 99]);
    expect(publish.mock.lastCall?.[2]).toMatchObject({
      killmail: { id: 2, sequence: 99, cursor: 10_002 },
    });
    expect(publish.mock.lastCall?.[3]).toBe(true);
    expect(state.latestKillmails(now)?.lastCursor).toBe(10_002);
    state.close();
  });

  it("rejects old replays and ties without spending a cursor, including against hourly history", () => {
    const state = new R2z2StateRepository(":memory:");
    const put = (at: number, current?: NamedKillmail) =>
      state.commit(filePosition(10_000), false, null, 0, {
        nowMs: at,
        entries: [],
        ...(current === undefined ? {} : { current }),
      });
    expect(put(firstWrite, entry(1, 10_000, 100))?.killmail.cursor).toBe(10_001);
    put(firstWrite + HISTORY_INTERVAL_MS + 1);
    expect(put(firstWrite + HISTORY_INTERVAL_MS + 2, entry(1, 10_001, 99))).toBeUndefined();
    expect(put(firstWrite + HISTORY_INTERVAL_MS + 3, entry(1, 10_000, 100))).toBeUndefined();
    expect(put(firstWrite + HISTORY_INTERVAL_MS + 4, entry(1, 100, 101))?.killmail.cursor).toBe(
      10_002,
    );
    put(firstWrite + HISTORY_INTERVAL_MS * 2 + 2);
    expect(state.systemKillmails(systemId)?.killmails).toMatchObject([
      { id: 1, sequence: 100, cursor: 10_002 },
    ]);
    state.close();
  });

  it("rolls back all writes when the history copy fails, and can retry the same cycle", () => {
    const path = join(folder, "interrupted.sqlite");
    const state = new R2z2StateRepository(path);
    state.commit(filePosition(1), false, null, 0, { nowMs: firstWrite, entries: [entry(1, 1)] });
    const db = new DatabaseSync(path);
    db.exec(`
      CREATE TRIGGER fail_copy BEFORE INSERT ON history_kill
      BEGIN SELECT RAISE(ABORT, 'copy failed'); END
    `);
    const nowMs = firstWrite + HISTORY_INTERVAL_MS + 1;
    const cycle = () => {
      state.commit(filePosition(2), false, null, 0, { nowMs, entries: [entry(2, 2)] });
    };
    const latest = state.latestKillmails(nowMs);
    expect(cycle).toThrow("copy failed");
    expect(state.position()).toEqual(filePosition(1));
    expect(state.latestKillmails(nowMs)).toEqual(latest);
    expect(state.systemKillmails(systemId)).toBeNull();
    expect(state.filesDue(nowMs)).toBe(true);
    db.exec("DROP TRIGGER fail_copy");
    cycle();
    expect(state.latestKillmails(nowMs)).toMatchObject({
      lastCursor: 3,
      killmails: [{ id: 2, cursor: 3 }],
    });
    expect(state.systemKillmails(systemId)?.killmails.map(({ id }) => id)).toEqual([2, 1]);
    db.close();
    state.close();
  });
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("R2z2StateRepository", () => {
  it("starts empty", () => {
    const state = new R2z2StateRepository(":memory:");

    expect(state.blockedUntilMs()).toBe(0);
    expect(state.sequenceAskedMs()).toBe(0);
    expect(state.position()).toBeNull();
    expect(state.missesSince(0)).toEqual([]);
    expect(state.killsSince(0)).toEqual([]);
  });

  it("keeps everything for the next one to open the file, creating its folder", () => {
    const path = join(folder, "new", "state.sqlite");
    const first = new R2z2StateRepository(path);
    const position = {
      next: 2,
      older: null,
      olderGaps: 0,
      head: 1,
      oldestMs: 10,
      lastAnswerMs: 20,
      lastAskMs: 30,
      catchingUp: false,
      tipRetryAtMs: 40,
      misses: 1,
      skipped: 0,
    };
    first.savePosition(position);
    first.block(5000);
    first.block(4000); // never shortened
    first.markSequenceAsked(100);
    first.addMiss(10, 0);
    first.addMiss(70, 10); // forgets the one at 10
    first.keepKill(1, 300, "new");
    first.keepKill(2, 200, "old");
    first.keepKill(1, 300, "republished");
    first.close();

    const second = new R2z2StateRepository(path);

    expect(second.position()).toEqual(position);
    expect(second.blockedUntilMs()).toBe(5000);
    expect(second.sequenceAskedMs()).toBe(100);
    expect(second.missesSince(0)).toEqual([70]);
    expect(second.killsSince(0)).toEqual([
      { publishedMs: 200, body: "old" },
      { publishedMs: 300, body: "republished" },
    ]);
    expect(second.killsSince(250)).toEqual([{ publishedMs: 300, body: "republished" }]);
    second.clearKills();
    expect(second.killsSince(0)).toEqual([]);
    second.close();
  });

  it("takes over the kills an older version saved", () => {
    const path = join(folder, "older.sqlite");
    const older = new DatabaseSync(path);
    older.exec(`
      CREATE TABLE kill (id INTEGER PRIMARY KEY, occurred INTEGER NOT NULL, body TEXT NOT NULL);
      INSERT INTO kill VALUES (1, 300, 'saved before');
    `);
    older.close();

    const state = new R2z2StateRepository(path);

    expect(state.killsSince(0)).toEqual([{ publishedMs: 300, body: "saved before" }]);
    state.close();
  });

  it("can be open only once at a time", () => {
    const path = join(folder, "locked.sqlite");
    const first = new R2z2StateRepository(path);

    expect(() => new R2z2StateRepository(path, 0)).toThrow("database is locked");

    first.close();
    new R2z2StateRepository(path, 0).close();
  });

  it("refuses a file that is not a database, and releases it", () => {
    const path = join(folder, "damaged.sqlite");
    writeFileSync(path, "this is not a database, but long enough to be read as one".repeat(10));

    expect(() => new R2z2StateRepository(path, 0)).toThrow("not a database");

    rmSync(path);
    new R2z2StateRepository(path, 0).close();
  });
});
