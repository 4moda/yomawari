import { afterEach, describe, expect, it, vi } from "vitest";
import { R2z2StateRepository } from "./r2z2-state.repository";
import {
  FEED_MISSES_PER_MINUTE,
  FEED_REQUEST_GAP_MS,
  FEED_RETENTION_MS,
  FEED_SEQUENCE_GAP_MS,
  FEED_TIP_WAIT_MS,
  RunKillmailFeed,
} from "../../application/activity/run-killmail-feed.usecase";
import type { FeedEvents } from "../../application/activity/killmail-feed.port";
import { R2Z2_URL, ZkillboardFeedClient } from "./zkillboard-feed.client";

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
  const now = vi.fn(() => new Date(nowMs));
  const publish = vi.fn<FeedEvents["publish"]>();
  const boot = () =>
    new RunKillmailFeed(new ZkillboardFeedClient(fetchFn), state, { publish }, now);
  let feed = boot();
  return {
    get feed() {
      return feed;
    },
    state,
    publish,
    now,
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

describe("R2Z2 feed with fake HTTP", () => {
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
    // Wait 6 seconds after the 404, then use the remaining tip delay to backfill.
    const gap = FEED_REQUEST_GAP_MS;
    expect(waits).toEqual([gap, gap, gap, 6000, gap, gap, FEED_TIP_WAIT_MS - 6000 - 2 * gap]);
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
      12_000, 48_000, 48_000, 60_000,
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
    ["429 without Retry-After", 429, undefined, 5 * MINUTE],
    ["429 with a short Retry-After", 429, "1", 5 * MINUTE],
    ["429 with a longer Retry-After", 429, "7200", 120 * MINUTE],
    ["429 with an absurd Retry-After", 429, "9999999", 24 * 60 * MINUTE],
    ["403", 403, undefined, 5 * MINUTE],
  ])("stays away after a %s, also over restarts", async (_, status, retryAfter, wait) => {
    const headers: Record<string, string> =
      retryAfter === undefined ? {} : { "Retry-After": retryAfter };
    const files: Record<string, unknown> = {
      "sequence.json": new Response('{"error":"temporarily_blocked"}', { status, headers }),
    };
    const s = setup(files);

    await expect(s.feed.step()).rejects.toThrow("blocked the live feed");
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

  it("holds the next longer block after restarting the local reader", async () => {
    const s = setup({ "sequence.json": new Response(null, { status: 429 }) });
    await expect(s.feed.step()).rejects.toMatchObject({ kind: "rateLimited" });
    s.restart();
    s.pass(5 * MINUTE);
    await expect(s.feed.step()).rejects.toMatchObject({ kind: "rateLimited" });
    expect(s.feed.blockedUntil()).toEqual(new Date(START + 15 * MINUTE));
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

  it("holds backfill after a tip 404 even across restart", async () => {
    const s = setup({ "sequence.json": { sequence: 100 }, "99.json": file(1099, 2) });
    await s.steps(1);
    expect(await s.feed.step()).toBe(6000);
    s.restart();
    s.pass(5999);
    expect(await s.feed.step()).toBe(1);
    expect(s.requested()).toEqual(["sequence.json", "100.json"]);
    s.pass(1);
    await s.steps(1);
    expect(s.requested()).toEqual(["sequence.json", "100.json", "99.json"]);
  });

  it("backs off after errors and stays away when blocked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = setup({ "sequence.json": { sequence: 100 } });
    s.fetchFn.mockImplementationOnce(() => Promise.resolve(Response.json({ sequence: 100 })));
    for (const status of [500, 500, 429]) {
      s.fetchFn.mockImplementationOnce(() => Promise.resolve(new Response("test", { status })));
    }
    const waits: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const wait = await s.feed.run();
      s.pass(wait);
      waits.push(wait);
    }
    expect(waits).toEqual([FEED_REQUEST_GAP_MS, 12_000, 24_000, 60_000, 60_000, 60_000]);
    expect(s.fetchFn).toHaveBeenCalledTimes(4);
    expect(warn).toHaveBeenCalledWith({
      event: "feed_step_failed",
      reason: "rateLimited",
      httpStatus: 429,
      retryInMs: 60_000,
    });
  });

  it("restores the translated kill from a pre-R4a SQLite entry", async () => {
    const entry = file(1100, 5);
    const s = setup({ "sequence.json": { sequence: 100 }, "100.json": entry });
    await s.steps(2);
    s.state.keepKill(
      1100,
      entry.uploaded_at * 1000,
      JSON.stringify({ ...entry.esi, zkb: entry.zkb }),
    );

    s.restart();

    const kills = await s.feed.fetchRecentKills(LONG_AGO);
    expect(kills).toMatchObject([
      { id: 1100, occurredAt: new Date(entry.esi.killmail_time), totalValue: 1000 },
    ]);
    expect(s.publish).toHaveBeenCalledTimes(1);
  });

  it("rejects a damaged saved killmail before making a feed request", async () => {
    const s = setup({ "sequence.json": { sequence: 100 }, "100.json": file(1100, 5) });
    await s.steps(2);
    s.state.keepKill(1, START, "not JSON");
    const idle = setup({});
    expect(() => {
      new RunKillmailFeed(
        new ZkillboardFeedClient(idle.fetchFn),
        s.state,
        { publish: idle.publish },
        idle.now,
      );
    }).toThrow();
    expect(idle.fetchFn).not.toHaveBeenCalled();
  });

  it("emits a new kill once and keeps the newest copy when backfill arrives out of order", async () => {
    const s = setup({
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 1),
      "99.json": file(1100, 8),
      "98.json": file(1098, 9),
    });
    await s.steps(4);
    expect(s.publish).toHaveBeenCalledTimes(1);
    s.restart();
    await s.steps(1);
    expect(s.publish.mock.calls.map(([event]) => event.killmail.id)).toEqual([1100, 1098]);
    expect(s.publish.mock.calls[0]?.[1]).toMatchObject({
      sequence: 100,
      publishedMs: START - MINUTE,
    });
    expect(await s.feed.fetchRecentKills(new Date(START - 2 * MINUTE))).toMatchObject([
      { id: 1100 },
    ]);
  });

  it("keeps the highest sequence when the same kill was published in the same second", async () => {
    const original = file(1100, 1);
    const s = setup({
      "sequence.json": { sequence: 100 },
      "99.json": original,
      "100.json": original,
      "101.json": { ...original, zkb: { totalValue: 1200, npc: false } },
    });

    await s.steps(5);
    s.restart();

    expect(s.publish).toHaveBeenCalledTimes(1);
    expect(s.state.recentKills(0)).toMatchObject([{ sequence: 101 }]);
    expect(await s.feed.fetchRecentKills(LONG_AGO)).toMatchObject([{ id: 1100, totalValue: 1200 }]);
  });

  it.each([false, true])(
    "treats a republished ID as new after retention expires (restart: %s)",
    async (restart) => {
      const files: Record<string, unknown> = {
        "sequence.json": { sequence: 100 },
        "100.json": file(1100, 1),
        "99.json": file(1099, 119),
      };
      const s = setup(files);
      await s.steps(4);
      expect(s.publish.mock.calls.map(([event]) => event.killmail.id)).toEqual([1100, 1099]);

      s.pass(65_000);
      if (restart) s.restart();
      expect(await s.feed.fetchRecentKills(LONG_AGO)).toMatchObject([{ id: 1100 }]);

      files["101.json"] = { ...file(1099, 119), uploaded_at: (START + MINUTE) / 1000 };
      await s.steps(1);

      expect(s.publish.mock.calls.map(([event]) => event.killmail.id)).toEqual([1100, 1099, 1099]);
      expect(s.state.recentKills(0)).toMatchObject([{ sequence: 100 }, { sequence: 101 }]);
    },
  );

  it("does not publish a kill that expires between reading and saving it", async () => {
    const s = setup({ "sequence.json": { sequence: 100 } });
    await s.steps(1);
    s.pass(FEED_REQUEST_GAP_MS);
    const expiresAt = START + 1000;
    s.fetchFn.mockImplementationOnce(() => {
      // The successful read records its timestamps just before and at the cutoff.
      let nowMs = expiresAt - 1;
      s.now.mockImplementation(() => {
        const at = new Date(nowMs);
        nowMs += 1;
        return at;
      });
      return Promise.resolve(
        Response.json({
          ...file(1100, 120),
          uploaded_at: (expiresAt - FEED_RETENTION_MS) / 1000,
        }),
      );
    });

    await s.feed.step();

    expect(s.state.position()?.next).toBe(101);
    expect(s.state.recentKills(0)).toEqual([]);
    expect(s.publish).not.toHaveBeenCalled();
  });

  it("retries the same sequence and suppresses events when a commit fails", async () => {
    const s = setup({ "sequence.json": { sequence: 100 }, "100.json": file(1100, 1) });
    await s.steps(1);
    vi.spyOn(s.state, "commit").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    await expect(s.feed.step()).rejects.toThrow("disk full");
    expect(s.publish).not.toHaveBeenCalled();
    s.pass(FEED_REQUEST_GAP_MS);
    await s.steps(1);
    expect(s.requested()).toEqual(["sequence.json", "100.json", "100.json"]);
    expect(s.publish).toHaveBeenCalledTimes(1);
  });

  it("keeps the persisted sequence.json cooldown when the cursor commit fails", async () => {
    const s = setup({
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 1),
      "99.json": file(1099, 2),
    });
    await s.steps(2);
    s.pass(FEED_SEQUENCE_GAP_MS);
    await s.steps(1);
    expect(s.state.position()?.checkHead).toBe(true);

    vi.spyOn(s.state, "commit").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    await expect(s.feed.step()).rejects.toThrow("disk full");
    expect(s.requested().at(-1)).toBe("sequence.json");
    expect(s.state.position()?.checkHead).toBe(true);

    s.restart();
    await s.steps(1);

    expect(s.requested().at(-1)).toBe("99.json");
    expect(s.timesOf("sequence.json")).toHaveLength(2);
  });

  it("holds a block that cannot be saved", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = setup({ "sequence.json": new Response("blocked", { status: 429 }) });
    vi.spyOn(s.state, "block").mockImplementation(() => {
      throw new Error("disk is full");
    });

    await expect(s.feed.step()).rejects.toThrow("blocked the live feed");

    expect(s.feed.blockedUntil()).toEqual(new Date(START + 5 * MINUTE));
    expect(await s.steps(1)).toEqual([MINUTE]);
    expect(s.requested()).toEqual(["sequence.json"]);
    expect(warn).toHaveBeenCalledWith({
      event: "feed_block_save_failed",
      retryAt: new Date(START + 5 * MINUTE).toISOString(),
    });
  });

  it("backs off without requests while the state cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = setup({});
    s.state.close();
    const waits = [await s.feed.run(), await s.feed.run(), await s.feed.run()];
    expect(waits).toEqual([12_000, 24_000, 48_000]);
    expect(s.feed.blockedUntil()).toBeNull();
    expect(s.fetchFn).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith({ event: "feed_state_read_failed" });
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

describe("ZkillboardFeedClient HTTP translation", () => {
  it("distinguishes a missing killmail file from missing head info", async () => {
    const client = new ZkillboardFeedClient(() =>
      Promise.resolve(new Response("not found", { status: 404 })),
    );
    await expect(client.readFile(100)).resolves.toBe("missing");
    await expect(client.readSequence()).rejects.toMatchObject({
      message: "zKillboard has no sequence.json",
      kind: "missing",
      retryAfterMs: 0,
      retryable: false,
    });
  });

  it.each([
    { status: 403, header: null, expectedMs: 0 },
    { status: 429, header: null, expectedMs: 0 },
    { status: 429, header: "7200", expectedMs: 7_200_000 },
    { status: 429, header: "-5", expectedMs: 0 },
    { status: 429, header: "not-a-number", expectedMs: 0 },
    { status: 429, header: "1e309", expectedMs: 0 },
    { status: 429, header: "1e308", expectedMs: 0 },
    { status: 429, header: "9999999", expectedMs: 9_999_999_000 },
  ])(
    "translates $status with Retry-After=$header into rateLimited",
    async ({ status, header, expectedMs }) => {
      const headers = header === null ? undefined : { "Retry-After": header };
      const client = new ZkillboardFeedClient(() =>
        Promise.resolve(new Response("blocked", { status, ...(headers ? { headers } : {}) })),
      );
      await expect(client.readFile(100)).rejects.toMatchObject({
        message: "zKillboard blocked the live feed",
        kind: "rateLimited",
        retryAfterMs: expectedMs,
        httpStatus: status,
        retryable: false,
      });
    },
  );

  it.each([
    ["Too many 404s from this address", "excessive_404s"],
    ["Repeated polling of sequence.json", "sequence_polling"],
    ["Too many requests per second", "request_rate"],
    ["An unrecognized detail", "temporarily_blocked"],
  ])(
    "classifies a documented 429 diagnostic without retaining its message",
    async (message, reason) => {
      const client = new ZkillboardFeedClient(() =>
        Promise.resolve(Response.json({ error: "temporarily_blocked", message }, { status: 429 })),
      );
      await expect(client.readFile(100)).rejects.toMatchObject({
        kind: "rateLimited",
        httpStatus: 429,
        blockReason: reason,
        message: "zKillboard blocked the live feed",
      });
    },
  );

  it.each([
    ["invalid JSON", (): string => "not json"],
    [
      "oversize JSON",
      (): string => JSON.stringify({ error: "temporarily_blocked", message: "404".repeat(2_000) }),
    ],
    [
      "a broken stream",
      (): ReadableStream<Uint8Array> =>
        new ReadableStream<Uint8Array>({
          start: (controller) => {
            controller.error(new Error("disconnected"));
          },
        }),
    ],
  ] as const)("keeps the rate limit if the diagnostic is %s", async (_, body) => {
    const client = new ZkillboardFeedClient(() =>
      Promise.resolve(
        new Response(body(), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "600" },
        }),
      ),
    );
    await expect(client.readFile(100)).rejects.toMatchObject({
      kind: "rateLimited",
      httpStatus: 429,
      blockReason: undefined,
      retryAfterMs: 10 * MINUTE,
    });
  });

  it("accepts an HTTP-date Retry-After and ignores one in the past", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(START);
    try {
      const client = new ZkillboardFeedClient(() =>
        Promise.resolve(
          new Response(null, {
            status: 429,
            headers: { "Retry-After": new Date(START + 10 * MINUTE).toUTCString() },
          }),
        ),
      );
      await expect(client.readFile(100)).rejects.toMatchObject({ retryAfterMs: 10 * MINUTE });
      now.mockReturnValue(START + 11 * MINUTE);
      await expect(client.readFile(100)).rejects.toMatchObject({ retryAfterMs: 0 });
    } finally {
      now.mockRestore();
    }
  });

  it.each([
    { status: 500, retryable: true },
    { status: 502, retryable: true },
    { status: 400, retryable: false },
    { status: 410, retryable: false },
  ])("translates $status into failed (retryable: $retryable)", async ({ status, retryable }) => {
    const client = new ZkillboardFeedClient(() =>
      Promise.resolve(new Response("error", { status })),
    );
    await expect(client.readFile(100)).rejects.toMatchObject({
      message: "zKillboard could not serve the live feed",
      kind: "failed",
      retryAfterMs: 0,
      retryable,
    });
  });

  it.each([
    ["a lost connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["a timeout", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
    [
      "a body that breaks off",
      () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start: (controller) => {
                controller.error(new TypeError("terminated"));
              },
            }),
          ),
        ),
    ],
  ])("translates %s into failed, which never skips the file", async (_, fetchFn) => {
    const client = new ZkillboardFeedClient(fetchFn);
    const failed = { name: "Error", kind: "failed", retryable: false };
    await expect(client.readFile(100)).rejects.toMatchObject(failed);
    await expect(client.readSequence()).rejects.toMatchObject(failed);
  });
});
