import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { R2z2StateRepository } from "./r2z2-state.repository";
import {
  FEED_MISSES_PER_MINUTE,
  FEED_RETENTION_MS,
  FEED_SEQUENCE_GAP_MS,
  FEED_TIP_WAIT_MS,
  R2Z2_URL,
  ZKILLBOARD_FEED_TOKEN,
  ZkillboardFeedClient,
} from "./zkillboard-feed.client";

const START = Date.parse("2026-12-12T12:00:00Z");
const MINUTE = 60 * 1000;
const LONG_AGO = new Date(0);

/** One feed file for a kill that happened (and was published) `minutesAgo`. */
function file(id: number, minutesAgo: number) {
  const at = START - minutesAgo * MINUTE;
  return {
    killmail_id: id,
    hash: "abc",
    esi: {
      killmail_id: id,
      killmail_time: new Date(at).toISOString().replace(".000Z", "Z"),
      solar_system_id: 30000142,
      victim: { character_id: 90000001, ship_type_id: 603, items: [] },
      attackers: [{ character_id: 90000002, ship_type_id: 22456 }],
    },
    zkb: { totalValue: 1000, npc: false },
    uploaded_at: at / 1000,
  };
}

/** A fake R2Z2, a state that outlives a restart, and a clock that the spec moves by hand. */
function setup(files: Record<string, unknown>) {
  let nowMs = START;
  /** The clock's time of every request, by file name; true when it was answered with 404. */
  const times: [string, number, boolean][] = [];
  const fetchFn = vi.fn<typeof fetch>((input) => {
    const name = (input as string).slice(R2Z2_URL.length);
    const body = files[name];
    times.push([name, nowMs - START, body === undefined]);
    if (body instanceof Response) return Promise.resolve(body.clone());
    return Promise.resolve(
      body === undefined
        ? new Response("not found", { status: 404 })
        : new Response(JSON.stringify(body)),
    );
  });
  const state = new R2z2StateRepository(":memory:");
  const boot = () => new ZkillboardFeedClient(fetchFn, () => new Date(nowMs), undefined, state);
  let feed = boot();
  return {
    get feed() {
      return feed;
    },
    state,
    /** A new process: nothing is left but the state. */
    restart: () => {
      feed = boot();
    },
    fetchFn,
    requested: () => times.map(([name]) => name),
    timesOf: (wanted: string) => times.filter(([name]) => name === wanted).map(([, at]) => at),
    missTimes: () => times.filter(([, , missed]) => missed).map(([, at]) => at),
    pass: (ms: number) => {
      nowMs += ms;
    },
    /** Runs `count` steps, waiting what each asks for; returns the waits. */
    steps: async (count: number) => {
      const waits: number[] = [];
      for (let i = 0; i < count; i += 1) {
        const wait = await feed.step();
        waits.push(wait);
        nowMs += wait;
      }
      return waits;
    },
    /** Steps for `ms` of clock time, waiting out errors the way `run` would. */
    runFor: async (ms: number) => {
      const end = nowMs + ms;
      while (nowMs < end) {
        nowMs += await feed.step().catch(() => FEED_TIP_WAIT_MS);
      }
    },
  };
}

/** The most of these times that fall within any one window. */
function mostWithin(times: number[], windowMs: number): number {
  return Math.max(
    0,
    ...times.map((from) => times.filter((t) => t >= from && t < from + windowMs).length),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ZkillboardFeedClient", () => {
  it("has no data before the first killmail, rather than an empty list", async () => {
    const s = setup({ "sequence.json": { sequence: 100 } });

    expect(s.feed.historySince()).toBeNull();
    await expect(s.feed.fetchRecentKills(LONG_AGO)).rejects.toThrow("No current data");
    expect(s.fetchFn).not.toHaveBeenCalled();

    await s.steps(1);
    await expect(s.feed.fetchRecentKills(LONG_AGO)).rejects.toThrow("No current data");
  });

  it("reads new files up to the tip, then fills the last 2 hours backwards", async () => {
    const s = setup({
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 10),
      "101.json": file(1101, 6),
      "99.json": file(1099, 30),
      "98.json": file(1098, 90),
      "97.json": file(1097, 121),
      "96.json": file(1096, 130),
    });

    const waits = await s.steps(7);

    expect(s.requested()).toEqual([
      "sequence.json",
      "100.json",
      "101.json",
      "102.json", // not there yet
      "99.json",
      "98.json",
      "97.json", // older than 2 hours: the history is filled
    ]);
    // Half a second apart; the last wait is what is left since 102 was not there.
    expect(waits).toEqual([500, 500, 500, 500, 500, 500, FEED_TIP_WAIT_MS - 3 * 500]);
    const kills = await s.feed.fetchRecentKills(LONG_AGO);
    expect(kills.map((kill) => kill.id).sort()).toEqual([1098, 1099, 1100, 1101]);
    expect(kills[0]).toMatchObject({ systemId: 30000142, totalValue: 1000 });
    const since = new Date(START - 20 * MINUTE);
    expect((await s.feed.fetchRecentKills(since)).map((kill) => kill.id).sort()).toEqual([
      1100, 1101,
    ]);

    const [, init] = s.fetchFn.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("User-Agent")).toBe("yomawari");
  });

  it("asks for a missing file again later and later, up to once a minute", async () => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 5),
    };
    const s = setup(files);

    await s.runFor(4 * MINUTE);

    // No old files at all: the backfill ends after 5 of them.
    expect(s.timesOf("95.json")).toHaveLength(1);
    expect(s.timesOf("94.json")).toHaveLength(0);
    const tries = s.timesOf("101.json");
    // The first retry waits longer: that 404 and the 5 old ones are the minute's 6.
    expect(tries.slice(1, 5).map((at, i) => at - (tries[i] ?? 0))).toEqual([
      60_000, 24_000, 48_000, 60_000,
    ]);

    files["101.json"] = file(1101, -4);
    await s.runFor(MINUTE);
    expect(await s.feed.fetchRecentKills(LONG_AGO)).toHaveLength(2);
  });

  it("steps over a number that will never exist, once sequence.json shows later ones", async () => {
    const files: Record<string, unknown> = { "sequence.json": { sequence: 100 } };
    const s = setup(files);
    await s.runFor(1000);
    files["sequence.json"] = { sequence: 103 };
    files["101.json"] = file(1101, 3);
    files["103.json"] = file(1103, 1);

    await s.runFor(12 * MINUTE);

    const ids = (await s.feed.fetchRecentKills(LONG_AGO)).map((kill) => kill.id).sort();
    expect(ids).toEqual([1101, 1103]);
  });

  it.each([
    ["restarts below", 5],
    ["jumps far above", 5000],
  ])("starts over when the numbering %s where it was", async (_, sequence) => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 1000 },
      "1000.json": file(1, 5),
    };
    const s = setup(files);
    await s.runFor(10_000);
    files["sequence.json"] = { sequence };
    files[`${String(sequence)}.json`] = file(2, 0);

    await s.runFor(12 * MINUTE);

    expect((await s.feed.fetchRecentKills(LONG_AGO)).map((kill) => kill.id)).toEqual([2]);
  });

  it("stays current while the feed is merely quiet, but not when it only answers 404", async () => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 5),
    };
    const s = setup(files);

    await s.runFor(15 * MINUTE);
    expect(s.feed.historySince()).not.toBeNull();

    delete files["sequence.json"];
    await s.runFor(12 * MINUTE);
    expect(s.feed.historySince()).toBeNull();
    await expect(s.feed.fetchRecentKills(LONG_AGO)).rejects.toThrow("No current data");
  });

  it("stays well inside R2Z2's limits with nothing to read and a restart every 10 seconds", async () => {
    const s = setup({ "sequence.json": { sequence: 100 } });

    for (let i = 0; i < 180; i += 1) {
      await s.runFor(10_000);
      s.restart();
    }

    expect(mostWithin(s.missTimes(), MINUTE)).toBeLessThanOrEqual(FEED_MISSES_PER_MINUTE);
    expect(mostWithin(s.timesOf("sequence.json"), FEED_SEQUENCE_GAP_MS)).toBe(1);
  });

  it("asks for nothing while there were 6 404s in the last minute", async () => {
    const s = setup({ "sequence.json": { sequence: 100 } });
    for (let i = 0; i < FEED_MISSES_PER_MINUTE; i += 1) s.state.addMiss(START - 20_000, 0);

    expect(await s.steps(1)).toEqual([40_000]);
    expect(s.fetchFn).not.toHaveBeenCalled();
  });

  it("goes on after a restart where it stopped, with the history, without sequence.json", async () => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 5),
      "99.json": file(1099, 30),
    };
    const s = setup(files);
    await s.runFor(2 * MINUTE);
    const before = s.requested().length;

    s.restart();
    expect((await s.feed.fetchRecentKills(LONG_AGO)).map((kill) => kill.id)).toEqual([1099, 1100]);
    expect(s.feed.historySince()).toEqual(new Date(START - 30 * MINUTE));

    files["101.json"] = file(1101, 0);
    await s.runFor(MINUTE);

    expect(s.requested().slice(before)[0]).toBe("101.json");
    expect(s.requested().filter((name) => name === "sequence.json")).toHaveLength(1);
    expect(await s.feed.fetchRecentKills(LONG_AGO)).toHaveLength(3);
  });

  it("waits out the rest of a missing file's wait after a restart", async () => {
    const s = setup({ "sequence.json": { sequence: 100 } });
    // sequence.json, 100 (missing), then 5 old files (missing).
    await s.steps(2);
    s.restart();
    await s.steps(1);
    expect(s.timesOf("100.json")).toHaveLength(1);
  });

  it.each([
    ["429 without Retry-After", 429, undefined, 60 * MINUTE],
    ["429 with a short Retry-After", 429, "1", 60 * MINUTE],
    ["429 with a longer Retry-After", 429, "7200", 120 * MINUTE],
    ["429 with an absurd Retry-After", 429, "9999999", 24 * 60 * MINUTE],
    ["403", 403, undefined, 60 * MINUTE],
  ])("stays away after a %s, also over restarts", async (_, status, retryAfter, wait) => {
    const headers: Record<string, string> =
      retryAfter === undefined ? {} : { "Retry-After": retryAfter };
    const files: Record<string, unknown> = {
      "sequence.json": new Response('{"error":"temporarily_blocked"}', { status, headers }),
    };
    const s = setup(files);

    await expect(s.feed.step()).rejects.toThrow("temporarily_blocked");
    expect(s.feed.blockedUntil()).toEqual(new Date(START + wait));

    s.restart();
    expect(s.feed.blockedUntil()).toEqual(new Date(START + wait));
    s.pass(wait - MINUTE);
    expect(await s.steps(1)).toEqual([MINUTE]);
    expect(s.requested()).toEqual(["sequence.json"]);

    files["sequence.json"] = { sequence: 100 };
    await s.steps(1);
    expect(s.feed.blockedUntil()).toBeNull();
    expect(s.requested()).toEqual(["sequence.json", "sequence.json"]);
  });

  it("skips a body that is not JSON, new or old", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = setup({
      "sequence.json": { sequence: 100 },
      "100.json": new Response("<html>"),
      "101.json": file(1101, 1),
      "99.json": new Response("<html>"),
      "98.json": file(1098, 30),
    });

    await s.runFor(MINUTE);

    expect(await s.feed.fetchRecentKills(LONG_AGO)).toHaveLength(2);
    expect(s.timesOf("100.json")).toHaveLength(1);
    expect(s.timesOf("99.json")).toHaveLength(1);
  });

  it("skips a file after 5 server errors, new or old", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = setup({
      "sequence.json": { sequence: 100 },
      "100.json": new Response("oops", { status: 500 }),
      "101.json": file(1101, 1),
      "99.json": new Response("oops", { status: 502 }),
      "98.json": file(1098, 30),
    });

    await s.runFor(5 * MINUTE);

    expect(await s.feed.fetchRecentKills(LONG_AGO)).toHaveLength(2);
    expect(s.timesOf("100.json")).toHaveLength(5);
    expect(s.timesOf("99.json")).toHaveLength(5);
  });

  it("ends the backfill after 5 unreadable files in a row", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const files: Record<string, unknown> = { "sequence.json": { sequence: 100 } };
    for (let n = 50; n < 100; n += 1) files[`${String(n)}.json`] = {};
    const s = setup(files);

    await s.runFor(MINUTE);

    expect(s.requested()).toContain("95.json");
    expect(s.requested()).not.toContain("94.json");
  });

  it("skips a file it cannot read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = setup({
      "sequence.json": { sequence: 100 },
      "100.json": { unexpected: true },
      "101.json": file(1101, 1),
    });

    await s.steps(3);

    expect((await s.feed.fetchRecentKills(LONG_AGO)).map((kill) => kill.id)).toEqual([1101]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("keeps a kill for 2 hours from when it was published, also over a restart", async () => {
    // Happened 3 hours before START, posted to zKillboard only now.
    const late = { ...file(1100, 180), uploaded_at: START / 1000 };
    const s = setup({ "sequence.json": { sequence: 100 }, "100.json": late });
    await s.steps(2);

    s.restart();
    expect((await s.feed.fetchRecentKills(LONG_AGO)).map((kill) => kill.id)).toEqual([1100]);
    expect(await s.feed.fetchRecentKills(new Date(START - MINUTE))).toEqual([]);

    s.pass(FEED_RETENTION_MS);
    s.restart();
    expect(s.state.killsSince(0)).toEqual([]);
  });

  it("forgets old killmails and stops vouching for its data when the feed goes quiet", async () => {
    const s = setup({ "sequence.json": { sequence: 100 }, "100.json": file(1100, 5) });
    await s.steps(2);
    expect(s.feed.historySince()).toEqual(new Date(START - 5 * MINUTE));

    s.pass(11 * MINUTE);
    expect(s.feed.historySince()).toBeNull();

    // After more than 2 hours without an answer it starts over.
    s.pass(FEED_RETENTION_MS);
    await s.steps(1);
    expect(s.requested().at(-1)).toBe("sequence.json");
    await expect(s.feed.fetchRecentKills(LONG_AGO)).rejects.toThrow("No current data");
  });

  it("runs in the background, backing off after errors and staying away when blocked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let nowMs = START;
    const responses = [
      new Response(JSON.stringify({ sequence: 100 })),
      new Response("oops", { status: 500 }),
      new Response("oops", { status: 500 }),
      new Response("slow down", { status: 429 }),
    ];
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(responses.shift() as Response));
    const waits: number[] = [];
    const feed: ZkillboardFeedClient = new ZkillboardFeedClient(
      fetchFn,
      () => new Date(nowMs),
      (ms) => {
        nowMs += ms;
        waits.push(ms);
        if (waits.length === 6) feed.stop();
        return Promise.resolve();
      },
    );

    feed.start();
    feed.start(); // a second start does nothing
    await vi.waitFor(() => {
      expect(waits).toHaveLength(6);
    });

    // Slept a minute at a time while blocked, without asking.
    expect(waits).toEqual([500, 12_000, 24_000, 60_000, 60_000, 60_000]);
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("blocked the live feed"));
  });

  it("asks for nothing when started while a saved block lasts, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const state = new R2z2StateRepository(":memory:");
    state.block(START + MINUTE);
    const fetchFn = vi.fn<typeof fetch>();
    const feed: ZkillboardFeedClient = new ZkillboardFeedClient(
      fetchFn,
      () => new Date(START),
      () => {
        feed.stop();
        return Promise.resolve();
      },
    );

    feed.start(() => state);
    await Promise.resolve();

    expect(fetchFn).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("2026-12-12T12:01:00.000Z"));
  });

  it("stays off, asking nothing, when the state cannot be opened", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fetchFn = vi.fn<typeof fetch>();
    const feed = new ZkillboardFeedClient(fetchFn);

    feed.start(() => {
      throw new Error("database is locked");
    });
    await Promise.resolve();

    expect(fetchFn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("database is locked"));
    expect(feed.historySince()).toBeNull();
  });

  it("stays off, with no half history, when a saved killmail is damaged", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = setup({ "sequence.json": { sequence: 100 }, "100.json": file(1100, 5) });
    await s.steps(2);
    s.state.keepKill(1, START, "not JSON");
    const fetchFn = vi.fn<typeof fetch>();
    const feed = new ZkillboardFeedClient(fetchFn, () => new Date(START));

    feed.start(() => s.state);
    await Promise.resolve();

    expect(fetchFn).not.toHaveBeenCalled();
    expect(feed.historySince()).toBeNull();
  });

  it("holds a block that cannot be saved", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = setup({ "sequence.json": new Response("blocked", { status: 429 }) });
    vi.spyOn(s.state, "block").mockImplementation(() => {
      throw new Error("disk is full");
    });

    await expect(s.feed.step()).rejects.toThrow("blocked the live feed");

    expect(s.feed.blockedUntil()).toEqual(new Date(START + 60 * MINUTE));
    expect(await s.steps(1)).toEqual([MINUTE]);
    expect(s.requested()).toEqual(["sequence.json"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("disk is full"));
  });

  it("keeps running, asking nothing, while the state cannot be read or written", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const state = new R2z2StateRepository(":memory:");
    const fetchFn = vi.fn<typeof fetch>();
    const waits: number[] = [];
    const feed: ZkillboardFeedClient = new ZkillboardFeedClient(
      fetchFn,
      () => new Date(START),
      (ms) => {
        waits.push(ms);
        if (waits.length === 3) feed.stop();
        return Promise.resolve();
      },
      state,
    );
    state.close();

    feed.start();
    await vi.waitFor(() => {
      expect(waits).toHaveLength(3);
    });

    expect(waits).toEqual([12_000, 24_000, 48_000]);
    expect(feed.blockedUntil()).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cannot read the state"));
  });

  it("resolves through the DI container without making a request", () => {
    const container = new Container();
    container.register(ZKILLBOARD_FEED_TOKEN, { useClass: ZkillboardFeedClient });
    expect(container.resolve(ZKILLBOARD_FEED_TOKEN)).toBeInstanceOf(ZkillboardFeedClient);
  });

  it("vouches for no history after a break until the missed files are read", async () => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 1),
    };
    const s = setup(files);
    await s.steps(2);
    expect(s.feed.historySince()).toEqual(new Date(START - MINUTE));

    // Asleep for 30 minutes; two kills were published meanwhile, the second one just now.
    s.pass(30 * MINUTE);
    files["101.json"] = file(1101, -5);
    files["102.json"] = file(1102, -30);
    expect(s.feed.historySince()).toBeNull();

    await s.steps(1);
    expect(s.feed.historySince()?.getTime()).toBeGreaterThan(START + 30 * MINUTE);

    await s.steps(1);
    expect(s.feed.historySince()).toEqual(new Date(START - MINUTE));
  });
});
