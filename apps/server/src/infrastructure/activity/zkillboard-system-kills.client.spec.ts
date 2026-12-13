import { SYSTEM_KILLS_MAX } from "@yomawari/shared/activity";
import { describe, expect, it, vi } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  ZKILLBOARD_SYSTEM_KILLS_URL,
  ZkillboardBusyError,
  ZkillboardSystemKillsClient,
} from "./zkillboard-system-kills.client";

const TAMA = toSystemId(30002813);
const AMAMAKE = toSystemId(30002537);

const entry = {
  killmail_id: 140000001,
  killmail_time: "2026-12-12T11:00:00Z",
  solar_system_id: 30002813,
  victim: { character_id: 91000001, corporation_id: 98000001, ship_type_id: 587 },
  attackers: [{ character_id: 91000002 }, { ship_type_id: 90845 }],
  zkb: { hash: "abc", totalValue: 1234.5 },
};

function setUp(answer: () => Response = () => Response.json([entry])) {
  let nowMs = Date.parse("2026-12-12T12:00:00Z");
  const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(answer()));
  const sleep = vi.fn((ms: number) => {
    nowMs += ms;
    return Promise.resolve();
  });
  const client = new ZkillboardSystemKillsClient(fetchFn, () => new Date(nowMs), sleep);
  const pass = (ms: number) => {
    nowMs += ms;
  };
  return { client, fetchFn, sleep, pass };
}

describe("ZkillboardSystemKillsClient", () => {
  it("asks for the system with its User-Agent and translates the killmails", async () => {
    const { client, fetchFn } = setUp();

    const kills = await client.fetchSystemKills(TAMA);

    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${ZKILLBOARD_SYSTEM_KILLS_URL}30002813/`);
    expect(fetchFn.mock.calls[0]?.[1]?.headers).toMatchObject({ "User-Agent": "yomawari" });
    expect(kills).toHaveLength(1);
    expect(kills[0]).toMatchObject({
      id: 140000001,
      occurredAt: new Date("2026-12-12T11:00:00Z"),
      victim: { characterId: 91000001, shipTypeId: 587, allianceId: null },
      totalValue: 1234.5,
    });
    expect(kills[0]?.attackerCount).toBe(2);
    expect(kills[0]).not.toHaveProperty("attackers");
  });

  it("keeps only the newest kills, newest first", async () => {
    const total = SYSTEM_KILLS_MAX + 5;
    // The oldest comes first from zKillboard here.
    const entries = Array.from({ length: total }, (_, i) => ({
      ...entry,
      killmail_id: i + 1,
      killmail_time: `2026-12-12T11:${String(i).padStart(2, "0")}:00Z`,
    }));
    const { client } = setUp(() => Response.json(entries));

    const kills = await client.fetchSystemKills(TAMA);

    expect(kills).toHaveLength(SYSTEM_KILLS_MAX);
    expect(kills[0]?.id).toBe(total);
    expect(kills.at(-1)?.id).toBe(6);
  });

  it("leaves out entries that are malformed or have no time or victim", async () => {
    const { client } = setUp(() =>
      Response.json([{ killmail_id: 1, zkb: { hash: "a" } }, { killmail_id: "x" }, null, entry]),
    );

    expect((await client.fetchSystemKills(TAMA)).map((kill) => kill.id)).toEqual([140000001]);
  });

  it("gives an empty list for a system without kills", async () => {
    expect(await setUp(() => Response.json([])).client.fetchSystemKills(TAMA)).toEqual([]);
  });

  it("keeps a system's answer for 5 minutes", async () => {
    const { client, fetchFn, pass } = setUp();

    await client.fetchSystemKills(TAMA);
    pass(5 * 60_000 - 1);
    await client.fetchSystemKills(TAMA);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    pass(1);
    await client.fetchSystemKills(TAMA);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("shares one request between overlapping calls", async () => {
    const { client, fetchFn } = setUp();

    await Promise.all([client.fetchSystemKills(TAMA), client.fetchSystemKills(TAMA)]);

    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("spaces requests for different systems a second apart", async () => {
    const { client, sleep } = setUp();

    await client.fetchSystemKills(TAMA);
    expect(sleep).not.toHaveBeenCalled();
    await client.fetchSystemKills(AMAMAKE);

    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it("refuses a request that would wait more than 5 seconds, until the queue moves", async () => {
    let nowMs = Date.parse("2026-12-12T12:00:00Z");
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json([])));
    const waiting: (() => void)[] = [];
    const sleep = () => new Promise<void>((resolve) => waiting.push(resolve));
    const client = new ZkillboardSystemKillsClient(fetchFn, () => new Date(nowMs), sleep);
    const system = (i: number) => toSystemId(30000100 + i);

    // One goes at once, five wait 1 to 5 seconds.
    const accepted = Array.from({ length: 6 }, (_, i) => client.fetchSystemKills(system(i)));
    await expect(client.fetchSystemKills(system(6))).rejects.toThrow(ZkillboardBusyError);
    await expect(client.fetchSystemKills(system(7))).rejects.toThrow(ZkillboardBusyError);

    // A refused request takes no slot: a second later there is room for one again.
    nowMs += 1000;
    const next = client.fetchSystemKills(system(6));
    for (const wake of waiting) wake();
    await Promise.all([...accepted, next]);
    expect(fetchFn).toHaveBeenCalledTimes(7);
  });

  it("stays away as long as a 429 says", async () => {
    let limited = true;
    const { client, fetchFn, pass } = setUp(() =>
      limited
        ? new Response("slow down", { status: 429, headers: { "Retry-After": "30" } })
        : Response.json([]),
    );

    await expect(client.fetchSystemKills(TAMA)).rejects.toThrow("429");
    limited = false;
    pass(29_000);
    await expect(client.fetchSystemKills(AMAMAKE)).rejects.toThrow("rate limit");
    expect(fetchFn).toHaveBeenCalledTimes(1);

    pass(1000);
    expect(await client.fetchSystemKills(AMAMAKE)).toEqual([]);
  });

  it.each([
    ["a failure status", () => new Response("bad gateway", { status: 502 })],
    ["an error object", () => Response.json({ error: "Please provide an entity filter first." })],
    ["a list with nothing readable", () => Response.json([{ killmail_id: 1, zkb: {} }])],
  ])("rejects %s and does not ask again for 5 minutes", async (_, answer) => {
    const { client, fetchFn, pass } = setUp(answer);

    await expect(client.fetchSystemKills(TAMA)).rejects.toThrow();
    pass(5 * 60_000 - 1);
    await expect(client.fetchSystemKills(TAMA)).rejects.toThrow();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    pass(1);
    await expect(client.fetchSystemKills(TAMA)).rejects.toThrow();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("remembers a request that got no answer at all", async () => {
    const { client, fetchFn } = setUp(() => {
      throw new Error("timed out");
    });

    await expect(client.fetchSystemKills(TAMA)).rejects.toThrow("timed out");
    await expect(client.fetchSystemKills(TAMA)).rejects.toThrow("timed out");

    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
