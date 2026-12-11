import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import {
  FEED_REQUEST_GAP_MS,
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
  const fetchFn = vi.fn<typeof fetch>((input) => {
    const body = files[(input as string).slice(R2Z2_URL.length)];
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
    requested: () => fetchFn.mock.calls.map(([url]) => (url as string).slice(R2Z2_URL.length)),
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
    expect(waits.every((wait) => wait === FEED_REQUEST_GAP_MS)).toBe(true);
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

  it("waits 6 seconds at the tip once the history is filled, and reads what appears", async () => {
    const files: Record<string, unknown> = {
      "sequence.json": { sequence: 100 },
      "100.json": file(1100, 5),
    };
    const { feed, requested, steps } = setup(files);

    // sequence, 100, 101 (404), 99 (404: nothing older), then 101 again after its wait.
    await steps(4);
    const wait = await feed.step();
    expect(wait).toBe(FEED_TIP_WAIT_MS);

    files["101.json"] = file(1101, 0);
    await steps(1);
    expect(requested().at(-1)).toBe("101.json");
    expect(await feed.fetchRecentKills(LONG_AGO)).toHaveLength(2);
  });

  it("jumps over a number without a file when the feed has moved on", async () => {
    const files: Record<string, unknown> = { "sequence.json": { sequence: 100 } };
    const { requested, pass, feed } = setup(files);
    await feed.step();
    files["sequence.json"] = { sequence: 151 };

    for (let i = 0; i < 25 && !requested().includes("151.json"); i += 1) {
      await feed.step();
      pass(FEED_TIP_WAIT_MS);
    }

    expect(requested().filter((name) => name === "100.json")).toHaveLength(10);
    expect(requested()).toContain("151.json");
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
    ];
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(responses.shift() as Response));
    const waits: number[] = [];
    const feed: ZkillboardFeedClient = new ZkillboardFeedClient(
      fetchFn,
      () => new Date(START),
      (ms) => {
        waits.push(ms);
        if (waits.length === 4) feed.stop();
        return Promise.resolve();
      },
    );

    feed.start();
    feed.start(); // a second start does nothing
    await vi.waitFor(() => {
      expect(waits).toHaveLength(4);
    });

    expect(waits).toEqual([6000, 12_000, 120_000, 3_600_000]);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it("resolves through the DI container without making a request", () => {
    const container = new Container();
    container.register(ZKILLBOARD_FEED_TOKEN, { useClass: ZkillboardFeedClient });
    expect(container.resolve(ZKILLBOARD_FEED_TOKEN)).toBeInstanceOf(ZkillboardFeedClient);
  });
});
