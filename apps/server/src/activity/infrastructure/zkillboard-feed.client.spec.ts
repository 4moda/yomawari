import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import {
  FEED_RETENTION_MS,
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

/** A fake R2Z2 and a clock that the spec moves by hand. */
function setup(files: Record<string, unknown>) {
  let nowMs = START;
  /** The clock's time of every request, by file name. */
  const times: [string, number][] = [];
  const fetchFn = vi.fn<typeof fetch>((input) => {
    const name = (input as string).slice(R2Z2_URL.length);
    times.push([name, nowMs - START]);
    const body = files[name];
    if (body instanceof Response) return Promise.resolve(body.clone());
    return Promise.resolve(
      body === undefined
        ? new Response("not found", { status: 404 })
        : new Response(JSON.stringify(body)),
    );
  });
  const feed = new ZkillboardFeedClient(fetchFn, () => new Date(nowMs));
  return {
    feed,
    fetchFn,
    requested: () => times.map(([name]) => name),
    timesOf: (wanted: string) => times.filter(([name]) => name === wanted).map(([, at]) => at),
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ZkillboardFeedClient", () => {
  it("has no data before the first killmail, rather than an empty list", async () => {
    const { feed, fetchFn, steps } = setup({ "sequence.json": { sequence: 100 } });

    expect(feed.historySince()).toBeNull();
    await expect(feed.fetchRecentKills(LONG_AGO)).rejects.toThrow("No current data");
    expect(fetchFn).not.toHaveBeenCalled();

    await steps(1);
    await expect(feed.fetchRecentKills(LONG_AGO)).rejects.toThrow("No current data");
  });

  it("reads new files up to the tip, then fills the last 2 hours backwards", async () => {
    const { feed, fetchFn, requested, steps } = setup({
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 10),
      "101.json": file(1101, 6),
      "99.json": file(1099, 30),
      "98.json": file(1098, 90),
      "97.json": file(1097, 121),
      "96.json": file(1096, 130),
    });

    const waits = await steps(7);

    expect(requested()).toEqual([
      "sequence.json",
      "100.json",
      "101.json",
      "102.json", // not there yet
      "99.json",
      "98.json",
      "97.json", // older than 2 hours: the history is filled
    ]);
    // The last wait is what is left of the 6 seconds since 102 was not there.
    expect(waits).toEqual([200, 200, 200, 200, 200, 200, FEED_TIP_WAIT_MS - 3 * 200]);
    const kills = await feed.fetchRecentKills(LONG_AGO);
    expect(kills.map((kill) => kill.id).sort()).toEqual([1098, 1099, 1100, 1101]);
    expect(kills[0]).toMatchObject({ systemId: 30000142, totalValue: 1000 });
    const since = new Date(START - 20 * MINUTE);
    expect((await feed.fetchRecentKills(since)).map((kill) => kill.id).sort()).toEqual([
      1100, 1101,
    ]);

    const [, init] = fetchFn.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("User-Agent")).toBe("yomawari");
  });

  it("never asks for a missing file again within 6 seconds, also when the backfill ends", async () => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 5),
    };
    const { feed, timesOf, runFor } = setup(files);

    // No old files at all: the backfill ends after 20 of them, 4 seconds in.
    await runFor(30_000);

    expect(timesOf("80.json")).toHaveLength(1);
    expect(timesOf("79.json")).toHaveLength(0);
    const tries = timesOf("101.json");
    expect(tries.length).toBeGreaterThan(3);
    expect(tries.slice(1).map((at, i) => at - (tries[i] ?? 0))).toEqual(
      tries.slice(1).map(() => FEED_TIP_WAIT_MS),
    );

    files["101.json"] = file(1101, 0);
    await runFor(FEED_TIP_WAIT_MS);
    expect(await feed.fetchRecentKills(LONG_AGO)).toHaveLength(2);
  });

  it("steps over missing numbers one at a time, in both directions", async () => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 100 },
      "98.json": file(1098, 30), // 99 is missing
    };
    const { feed, timesOf, runFor } = setup(files);
    await runFor(1000);
    // The feed moves on, without ever having a file 100, 102 or 103.
    files["sequence.json"] = { sequence: 104 };
    files["101.json"] = file(1101, 3);
    files["104.json"] = file(1104, 1);

    await runFor(90_000);

    const ids = (await feed.fetchRecentKills(LONG_AGO)).map((kill) => kill.id).sort();
    expect(ids).toEqual([1098, 1101, 1104]);
    // Only the first gap waits for the minute's check.
    expect(timesOf("100.json")).toHaveLength(10);
    expect(timesOf("102.json")).toHaveLength(1);
    expect(timesOf("103.json")).toHaveLength(1);
  });

  it.each([
    ["restarts below", 5],
    ["jumps far above", 5000],
  ])("starts over when the numbering %s where it was", async (_, sequence) => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 1000 },
      "1000.json": file(1, 5),
    };
    const { feed, runFor } = setup(files);
    await runFor(10_000);
    files["sequence.json"] = { sequence };
    files[`${String(sequence)}.json`] = file(2, 0);

    await runFor(3 * MINUTE);

    expect((await feed.fetchRecentKills(LONG_AGO)).map((kill) => kill.id)).toEqual([2]);
  });

  it("stays current while the feed is merely quiet, but not when it only answers 404", async () => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 5),
    };
    const { feed, runFor } = setup(files);

    await runFor(15 * MINUTE);
    expect(feed.historySince()).not.toBeNull();

    delete files["sequence.json"];
    await runFor(11 * MINUTE);
    expect(feed.historySince()).toBeNull();
    await expect(feed.fetchRecentKills(LONG_AGO)).rejects.toThrow("No current data");
  });

  it("skips a body that is not JSON, new or old", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { feed, timesOf, runFor } = setup({
      "sequence.json": { sequence: 100 },
      "100.json": new Response("<html>"),
      "101.json": file(1101, 1),
      "99.json": new Response("<html>"),
      "98.json": file(1098, 30),
    });

    await runFor(MINUTE);

    expect(await feed.fetchRecentKills(LONG_AGO)).toHaveLength(2);
    expect(timesOf("100.json")).toHaveLength(1);
    expect(timesOf("99.json")).toHaveLength(1);
  });

  it("skips a file after 5 server errors, new or old", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { feed, timesOf, runFor } = setup({
      "sequence.json": { sequence: 100 },
      "100.json": new Response("oops", { status: 500 }),
      "101.json": file(1101, 1),
      "99.json": new Response("oops", { status: 502 }),
      "98.json": file(1098, 30),
    });

    await runFor(5 * MINUTE);

    expect(await feed.fetchRecentKills(LONG_AGO)).toHaveLength(2);
    expect(timesOf("100.json")).toHaveLength(5);
    expect(timesOf("99.json")).toHaveLength(5);
  });

  it("ends the backfill after 20 unreadable files in a row", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const files: Record<string, unknown> = { "sequence.json": { sequence: 100 } };
    for (let n = 50; n < 100; n += 1) files[`${String(n)}.json`] = {};
    const { requested, runFor } = setup(files);

    await runFor(MINUTE);

    expect(requested()).toContain("80.json");
    expect(requested()).not.toContain("79.json");
  });

  it("skips a file it cannot read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { feed, steps } = setup({
      "sequence.json": { sequence: 100 },
      "100.json": { unexpected: true },
      "101.json": file(1101, 1),
    });

    await steps(3);

    expect((await feed.fetchRecentKills(LONG_AGO)).map((kill) => kill.id)).toEqual([1101]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("forgets old killmails and stops vouching for its data when the feed goes quiet", async () => {
    const { feed, pass, requested, steps } = setup({
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 5),
    });
    await steps(2);
    expect(feed.historySince()).toEqual(new Date(START - 5 * MINUTE));

    pass(11 * MINUTE);
    expect(feed.historySince()).toBeNull();

    // After more than 2 hours without an answer it starts over.
    pass(FEED_RETENTION_MS);
    await steps(1);
    expect(requested().at(-1)).toBe("sequence.json");
    await expect(feed.fetchRecentKills(LONG_AGO)).rejects.toThrow("No current data");
  });

  it("runs in the background, backing off after errors and staying away when refused", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const responses = [
      new Response("oops", { status: 500 }),
      new Response("oops", { status: 500 }),
      new Response("slow down", { status: 429, headers: { "Retry-After": "120" } }),
      new Response("banned", { status: 403 }),
      new Response("slow down", { status: 429, headers: { "Retry-After": "0.001" } }),
      new Response("slow down", { status: 429, headers: { "Retry-After": "9999999" } }),
    ];
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(responses.shift() as Response));
    const waits: number[] = [];
    const feed: ZkillboardFeedClient = new ZkillboardFeedClient(
      fetchFn,
      () => new Date(START),
      (ms) => {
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

    // Retry-After is kept between a second and a day.
    expect(waits).toEqual([6000, 12_000, 120_000, 3_600_000, 1000, 86_400_000]);
    expect(fetchFn).toHaveBeenCalledTimes(6);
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
    const { feed, pass, steps } = setup(files);
    await steps(2);
    expect(feed.historySince()).toEqual(new Date(START - MINUTE));

    // Asleep for 30 minutes; two kills were published meanwhile, the second one just now.
    pass(30 * MINUTE);
    files["101.json"] = file(1101, -5);
    files["102.json"] = file(1102, -30);
    expect(feed.historySince()).toBeNull();

    await steps(1);
    expect(feed.historySince()?.getTime()).toBeGreaterThan(START + 30 * MINUTE);

    await steps(1);
    expect(feed.historySince()).toEqual(new Date(START - MINUTE));
  });
});
