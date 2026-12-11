import { describe, expect, it, vi } from "vitest";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  ZKILLBOARD_SYSTEM_KILLS_URL,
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
      systemId: TAMA,
      victim: { characterId: 91000001, shipTypeId: 587, allianceId: null },
      totalValue: 1234.5,
    });
    expect(kills[0]?.attackers).toHaveLength(2);
  });

  it("leaves out entries without a time or a victim", async () => {
    const { client } = setUp(() => Response.json([{ killmail_id: 1, zkb: { hash: "a" } }, entry]));

    expect((await client.fetchSystemKills(TAMA)).map((kill) => kill.id)).toEqual([140000001]);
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
  ])("rejects %s and asks again the next time", async (_, answer) => {
    const { client, fetchFn } = setUp(answer);

    await expect(client.fetchSystemKills(TAMA)).rejects.toThrow();
    await expect(client.fetchSystemKills(TAMA)).rejects.toThrow();

    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
