import { afterEach, describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { PILOT_SOURCE_TOKEN } from "../../application/pilot/pilot-source.port";
import { createCombatRecord } from "@yomawari/domain/pilot/combat-record.value";
import { createPilotProfile } from "@yomawari/domain/pilot/pilot-profile.entity";
import {
  ESI_PILOT_BASE_URL,
  EsiPilotClient,
  ZKILLBOARD_CHARACTER_STATS_BASE_URL,
} from "./esi-pilot.client";

const BASE_TIME = new Date("2026-12-08T12:00:00Z");
const CHAR_ID = toCharacterId(90000001);

function jsonResponse(
  body: unknown,
  options: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(JSON.stringify(body), {
    status: options.status ?? 200,
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiPilotClient.resolveCharacterIds", () => {
  it("resolves character names via POST /universe/ids/ and caches results for 1 hour", async () => {
    let now = new Date(BASE_TIME);
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          characters: [
            { id: 90000001, name: "Alpha Pilot" },
            { id: 90000002, name: "Beta Pilot" },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          characters: [{ id: 90000003, name: "Gamma Pilot" }],
        }),
      );
    const client = new EsiPilotClient(fetchFn, () => now);

    const first = await client.resolveCharacterIds([
      "Alpha Pilot",
      "alpha pilot",
      "Beta Pilot",
      "   ",
    ]);

    expect(first.get("alpha pilot")).toEqual({ id: toCharacterId(90000001), name: "Alpha Pilot" });
    expect(first.get("beta pilot")).toEqual({ id: toCharacterId(90000002), name: "Beta Pilot" });
    expect(first.size).toBe(2);

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${ESI_PILOT_BASE_URL}/universe/ids/`);
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get("User-Agent")).toBe("yomawari");
    expect(init?.body).toBe(JSON.stringify(["Alpha Pilot", "Beta Pilot"]));

    // Cached name is not re-sent; only the new name is requested.
    now = new Date(BASE_TIME.getTime() + 30 * 60 * 1000);
    const second = await client.resolveCharacterIds(["ALPHA PILOT", "Gamma Pilot"]);
    expect(second.get("alpha pilot")?.id).toBe(toCharacterId(90000001));
    expect(second.get("gamma pilot")?.id).toBe(toCharacterId(90000003));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[1]?.[1]?.body).toBe(JSON.stringify(["Gamma Pilot"]));
  });

  it("degrades gracefully to an empty map on ESI error or invalid JSON", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "Internal" }, { status: 500 }))
      .mockResolvedValueOnce(jsonResponse({ characters: [{ id: "bad" }] }));
    const client = new EsiPilotClient(fetchFn, () => BASE_TIME);

    expect((await client.resolveCharacterIds(["Alpha"])).size).toBe(0);
    expect((await client.resolveCharacterIds(["Beta"])).size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("distinguishes a missing profile from an upstream failure", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, { status: 404 }))
      .mockResolvedValueOnce(jsonResponse({}, { status: 503 }));
    const client = new EsiPilotClient(fetchFn, () => BASE_TIME);
    expect(await client.fetchPilotProfileStrict(CHAR_ID)).toBeNull();
    await expect(client.fetchPilotProfileStrict(CHAR_ID)).rejects.toThrow("503");
  });
});

describe("EsiPilotClient.fetchPilotProfile", () => {
  it("fetches character profile, honors Expires cache, and deduplicates in-flight calls", async () => {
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
        jsonResponse({
          name: "Alpha Pilot",
          corporation_id: 98_000_002,
          birthday: "2020-01-01T00:00:00Z",
          security_status: -4.5,
        }),
      );
    const client = new EsiPilotClient(fetchFn, () => now);

    const p1 = client.fetchPilotProfile(CHAR_ID);
    const p2 = client.fetchPilotProfile(CHAR_ID);
    resolveFetch(
      jsonResponse(
        {
          name: "Alpha Pilot",
          corporation_id: 1_000_167,
          alliance_id: null,
          birthday: "2020-01-01T00:00:00Z",
          security_status: 1.5,
        },
        { headers: { Expires: new Date(BASE_TIME.getTime() + 10 * 60 * 1000).toUTCString() } },
      ),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(r1).toEqual(
      createPilotProfile({
        characterId: CHAR_ID,
        name: "Alpha Pilot",
        corporationId: 1_000_167,
        allianceId: null,
        birthday: new Date("2020-01-01T00:00:00Z"),
        securityStatus: 1.5,
      }),
    );
    expect(r1?.isNpcCorp).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${ESI_PILOT_BASE_URL}/characters/90000001/`);

    // Before Expires -> cached.
    now = new Date(BASE_TIME.getTime() + 10 * 60 * 1000 - 1);
    expect(await client.fetchPilotProfile(CHAR_ID)).toBe(r1);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // At Expires -> refetches.
    now = new Date(BASE_TIME.getTime() + 10 * 60 * 1000);
    const refreshed = await client.fetchPilotProfile(CHAR_ID);
    expect(refreshed?.corporationId).toBe(98_000_002);
    expect(refreshed?.isNpcCorp).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("returns null without caching on HTTP or schema error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "Not found" }, { status: 404 }))
      .mockResolvedValueOnce(jsonResponse({ name: "Missing fields" }))
      .mockResolvedValueOnce(
        jsonResponse({
          name: "Recovered",
          corporation_id: 98_000_001,
          birthday: "2020-01-01T00:00:00Z",
        }),
      );
    const client = new EsiPilotClient(fetchFn, () => BASE_TIME);

    expect(await client.fetchPilotProfile(CHAR_ID)).toBeNull();
    expect(await client.fetchPilotProfile(CHAR_ID)).toBeNull();
    expect((await client.fetchPilotProfile(CHAR_ID))?.name).toBe("Recovered");
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("EsiPilotClient.fetchCombatRecord", () => {
  it("fetches zKillboard character stats, caches for 10 minutes, and deduplicates in-flight calls", async () => {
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
      .mockResolvedValueOnce(jsonResponse({ shipsDestroyed: 200, shipsLost: 15 }));
    const client = new EsiPilotClient(fetchFn, () => now);

    const p1 = client.fetchCombatRecord(CHAR_ID);
    const p2 = client.fetchCombatRecord(CHAR_ID);
    resolveFetch(
      jsonResponse({
        shipsDestroyed: 120,
        shipsLost: 10,
        activepvp: { kills: { count: 4 } },
      }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(r1).toEqual(createCombatRecord({ kills: 120, losses: 10, recentKillCount72h: 4 }));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${ZKILLBOARD_CHARACTER_STATS_BASE_URL}/90000001/`);

    // Before 10 minutes -> cached.
    now = new Date(BASE_TIME.getTime() + 10 * 60 * 1000 - 1);
    expect(await client.fetchCombatRecord(CHAR_ID)).toBe(r1);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // At 10 minutes -> refetches.
    now = new Date(BASE_TIME.getTime() + 10 * 60 * 1000);
    expect(await client.fetchCombatRecord(CHAR_ID)).toEqual(
      createCombatRecord({ kills: 200, losses: 15, recentKillCount72h: 0 }),
    );
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("returns null without caching when zKillboard fails, and resolves via DI container", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "rate limited" }, { status: 429 }))
      .mockResolvedValueOnce(jsonResponse({ shipsDestroyed: -5 }))
      .mockResolvedValueOnce(jsonResponse({}));
    const client = new EsiPilotClient(fetchFn, () => BASE_TIME);

    expect(await client.fetchCombatRecord(CHAR_ID)).toBeNull();
    expect(await client.fetchCombatRecord(CHAR_ID)).toBeNull();
    expect(await client.fetchCombatRecord(CHAR_ID)).toEqual(
      createCombatRecord({ kills: 0, losses: 0, recentKillCount72h: 0 }),
    );
    expect(warn).toHaveBeenCalledTimes(2);

    const container = new Container();
    container.register(PILOT_SOURCE_TOKEN, { useClass: EsiPilotClient });
    expect(container.resolve(PILOT_SOURCE_TOKEN)).toBeInstanceOf(EsiPilotClient);
  });
});
