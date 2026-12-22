import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";
import { EsiLocationClient, EsiLocationError } from "./esi-location.client";

const pilot = toCharacterId(90000001);
const other = toCharacterId(90000002);
const START = Date.parse("2026-12-12T12:00:00Z");

function answer(systemId: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ solar_system_id: systemId, station_id: 60003760 }), {
    status: 200,
    headers,
  });
}

/** A client whose ESI answers the given systems in turn, and a clock the spec moves. */
function setup(...responses: Response[]) {
  const fetchFn = vi.fn<typeof fetch>(() => {
    const response = responses.shift();
    return response ? Promise.resolve(response) : Promise.reject(new Error("no more responses"));
  });
  const clock = { ms: START };
  const client = new EsiLocationClient(fetchFn, () => new Date(clock.ms));
  return { client, fetchFn, clock };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiLocationClient", () => {
  it("asks ESI for the character's location with the token and User-Agent", async () => {
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
    const { client, fetchFn } = setup(answer(30000142));

    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000142);
    expect(timeoutSpy).toHaveBeenCalledExactlyOnceWith(ESI_TIMEOUT_MS);
    expect(fetchFn).toHaveBeenCalledWith(
      "https://esi.evetech.net/latest/characters/90000001/location/",
      expect.objectContaining({
        method: "GET",
        signal: timeoutController.signal,
        headers: {
          Accept: "application/json",
          Authorization: "Bearer access-1",
          "User-Agent": ESI_USER_AGENT,
        },
      }),
    );
  });

  it("rejects without caching when the request times out", async () => {
    const timedOut = new DOMException("Timed out", "TimeoutError");
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(timedOut)
      .mockResolvedValueOnce(answer(30000142));
    const client = new EsiLocationClient(fetchFn, () => new Date(START));

    await expect(client.fetchSystemId(pilot, "access-1")).rejects.toBe(timedOut);
    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000142);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("caches each character until Expires", async () => {
    const expires = new Date(START + 3_000).toUTCString();
    const { client, fetchFn, clock } = setup(
      answer(30000142, { expires }),
      answer(30002187),
      answer(30000144),
    );

    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000142);
    clock.ms = START + 2_999;
    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000142);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(await client.fetchSystemId(other, "access-2")).toBe(30002187);

    clock.ms = START + 3_000;
    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000144);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("caches for 5 seconds when ESI sends no Expires", async () => {
    const { client, fetchFn, clock } = setup(answer(30000142), answer(30000144));

    await client.fetchSystemId(pilot, "access-1");
    clock.ms = START + 4_999;
    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000142);
    clock.ms = START + 5_000;
    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000144);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("never caches longer than a minute", async () => {
    const expires = new Date(START + 3_600_000).toUTCString();
    const { client, clock } = setup(answer(30000142, { expires }), answer(30000144));

    await client.fetchSystemId(pilot, "access-1");
    clock.ms = START + 59_999;
    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000142);
    clock.ms = START + 60_000;
    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000144);
  });

  it("shares one request between simultaneous calls", async () => {
    const { client, fetchFn } = setup(answer(30000142));

    const results = await Promise.all([
      client.fetchSystemId(pilot, "access-1"),
      client.fetchSystemId(pilot, "access-1"),
    ]);

    expect(results).toEqual([30000142, 30000142]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("rejects on an ESI error without caching it", async () => {
    const { client } = setup(
      new Response(JSON.stringify({ error: "Timeout contacting tranquility" }), { status: 504 }),
      answer(30000142),
    );

    await expect(client.fetchSystemId(pilot, "access-1")).rejects.toThrow(
      new EsiLocationError(
        "ESI answered 504 (Timeout contacting tranquility) at https://esi.evetech.net/latest/characters/90000001/location/",
        504,
      ),
    );
    expect(await client.fetchSystemId(pilot, "access-1")).toBe(30000142);
  });

  it("rejects a body that is not a location", async () => {
    const { client } = setup(new Response("{}", { status: 200 }));

    await expect(client.fetchSystemId(pilot, "access-1")).rejects.toThrow();
  });
});
