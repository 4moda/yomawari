import { describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { Container } from "../../di/container";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import { toSystemId } from "../../shared-kernel/system-id.value";
import { KILLMAIL_SOURCE_TOKEN } from "../application/killmail-source.port";
import { createKillmail } from "../domain/killmail.entity";
import {
  ZKILLBOARD_RECENT_KILLS_URL,
  ZkillboardClient,
  ZkillboardError,
} from "./zkillboard.client";

const BASE_TIME = new Date("2026-12-08T12:00:00Z");
const ONE_HOUR_AGO = new Date("2026-12-08T11:00:00Z");

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("ZkillboardClient", () => {
  it("fetches recent kills, validates and translates enriched and minimal entries, and filters by since", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        jsonResponse([
          {
            killmail_id: 1001,
            solar_system_id: 30004759,
            killmail_time: "2026-12-08T11:45:00Z",
            victim: {
              character_id: 90000001,
              corporation_id: 98000001,
              alliance_id: 99000001,
              ship_type_id: 603,
            },
            attackers: [
              {
                character_id: 90000002,
                corporation_id: 98000002,
                alliance_id: 0,
                ship_type_id: 22456,
              },
            ],
            zkb: {
              locationID: 40009082,
              hash: "abc123",
              totalValue: 12_345_678.9,
              npc: false,
            },
          },
          {
            // Minimal payload without solar_system_id is accepted cleanly and skipped.
            killmail_id: 1002,
            zkb: { locationID: 40009083, hash: "def456", totalValue: 500_000 },
          },
          {
            // Entry with solar_system_id but no killmail_time or victim/attackers defaults safely.
            killmail_id: 1003,
            solar_system_id: 30000142,
            zkb: { totalValue: 250_000 },
          },
          {
            // Older than `since` -> excluded by filter.
            killmail_id: 1004,
            solar_system_id: 30000142,
            killmail_time: "2026-12-08T10:30:00Z",
            zkb: { totalValue: 100 },
          },
        ]),
      ),
    );
    const client = new ZkillboardClient(fetchFn, () => BASE_TIME);

    const kills = await client.fetchRecentKills(ONE_HOUR_AGO);

    expect(kills).toEqual([
      createKillmail({
        id: 1001,
        occurredAt: new Date("2026-12-08T11:45:00Z"),
        systemId: toSystemId(30004759),
        victim: {
          characterId: toCharacterId(90000001),
          corporationId: 98000001,
          allianceId: 99000001,
          shipTypeId: 603,
          shipGroupId: null,
        },
        attackers: [
          {
            characterId: toCharacterId(90000002),
            corporationId: 98000002,
            allianceId: null,
            shipTypeId: 22456,
            shipGroupId: null,
          },
        ],
        totalValue: 12_345_678.9,
      }),
      createKillmail({
        id: 1003,
        occurredAt: BASE_TIME,
        systemId: toSystemId(30000142),
        victim: {
          characterId: null,
          corporationId: null,
          allianceId: null,
          shipTypeId: null,
          shipGroupId: null,
        },
        attackers: [],
        totalValue: 250_000,
      }),
    ]);

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(ZKILLBOARD_RECENT_KILLS_URL);
    expect(init?.method).toBe("GET");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get("User-Agent")).toBe("yomawari");
    expect(new Headers(init?.headers).get("Accept")).toBe("application/json");
  });

  it("caches for 2 minutes and deduplicates in-flight requests", async () => {
    let now = new Date(BASE_TIME);
    let resolveFetch!: (res: Response) => void;
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      )
      .mockResolvedValueOnce(
        jsonResponse([
          { killmail_id: 2002, solar_system_id: 30000142, killmail_time: "2026-12-08T12:01:00Z" },
        ]),
      );
    const client = new ZkillboardClient(fetchFn, () => now);

    const p1 = client.fetchRecentKills(ONE_HOUR_AGO);
    const p2 = client.fetchRecentKills(ONE_HOUR_AGO);
    resolveFetch(
      jsonResponse([
        { killmail_id: 2001, solar_system_id: 30000142, killmail_time: "2026-12-08T11:50:00Z" },
      ]),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(r1).toHaveLength(1);
    expect(r2).toHaveLength(1);

    // Still cached before 2 minutes, and honors a stricter `since` cutoff against the cache.
    now = new Date(BASE_TIME.getTime() + 2 * 60 * 1000 - 1);
    expect(await client.fetchRecentKills(new Date("2026-12-08T11:55:00Z"))).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // At 2 minutes -> refetches.
    now = new Date(BASE_TIME.getTime() + 2 * 60 * 1000);
    const refreshed = await client.fetchRecentKills(ONE_HOUR_AGO);
    expect(refreshed.map((k) => k.id)).toEqual([2002]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid since, HTTP errors, and invalid JSON shape without caching failures", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "rate limited" }, 429))
      .mockResolvedValueOnce(jsonResponse([{ killmail_id: "not-a-number" }]))
      .mockResolvedValueOnce(jsonResponse([]));
    const client = new ZkillboardClient(fetchFn, () => BASE_TIME);

    await expect(client.fetchRecentKills(new Date(Number.NaN))).rejects.toThrow(RangeError);
    expect(fetchFn).not.toHaveBeenCalled();

    await expect(client.fetchRecentKills(ONE_HOUR_AGO)).rejects.toThrow(
      new ZkillboardError(`zKillboard answered 429 at ${ZKILLBOARD_RECENT_KILLS_URL}`, 429),
    );
    await expect(client.fetchRecentKills(ONE_HOUR_AGO)).rejects.toThrow(ZodError);
    expect(await client.fetchRecentKills(ONE_HOUR_AGO)).toEqual([]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("resolves through the DI container", () => {
    const container = new Container();
    container.register(KILLMAIL_SOURCE_TOKEN, { useClass: ZkillboardClient });
    expect(container.resolve(KILLMAIL_SOURCE_TOKEN)).toBeInstanceOf(ZkillboardClient);
  });
});
