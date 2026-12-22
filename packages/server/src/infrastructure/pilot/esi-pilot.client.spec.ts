import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { createPilotProfile } from "@yomawari/shared/domain/pilot/pilot-profile.entity";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";
import { ESI_PILOT_BASE_URL, EsiPilotClient } from "./esi-pilot.client";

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
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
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
    expect(timeoutSpy).toHaveBeenCalledExactlyOnceWith(ESI_TIMEOUT_MS);
    expect(init?.signal).toBe(timeoutController.signal);
    const headers = new Headers(init?.headers);
    expect(headers.get("User-Agent")).toBe(ESI_USER_AGENT);
    expect(headers.get("Accept")).toBe("application/json");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.has("authorization")).toBe(false);
    expect(init?.body).toBe(JSON.stringify(["Alpha Pilot", "Beta Pilot"]));

    // Cached name is not re-sent; only the new name is requested.
    now = new Date(BASE_TIME.getTime() + 30 * 60 * 1000);
    const second = await client.resolveCharacterIds(["ALPHA PILOT", "Gamma Pilot"]);
    expect(second.get("alpha pilot")?.id).toBe(toCharacterId(90000001));
    expect(second.get("gamma pilot")?.id).toBe(toCharacterId(90000003));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[1]?.[1]?.body).toBe(JSON.stringify(["Gamma Pilot"]));
  });

  it("rejects upstream failures in strict name resolution", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({ characters: [{ id: "bad" }] }));
    const client = new EsiPilotClient(fetchFn, () => BASE_TIME);
    await expect(client.resolveCharacterIds(["Alpha"], true)).rejects.toThrow();
    await expect(client.resolveCharacterIds(["Alpha"], true)).rejects.toThrow();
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
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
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
    expect(timeoutSpy).toHaveBeenCalledExactlyOnceWith(ESI_TIMEOUT_MS);
    const [profileUrl, profileInit] = fetchFn.mock.calls[0] ?? [];
    expect(profileUrl).toBe(`${ESI_PILOT_BASE_URL}/characters/90000001/`);
    expect(profileInit?.signal).toBe(timeoutController.signal);
    const profileHeaders = new Headers(profileInit?.headers);
    expect(profileHeaders.get("User-Agent")).toBe(ESI_USER_AGENT);
    expect(profileHeaders.get("Accept")).toBe("application/json");
    expect(profileHeaders.has("authorization")).toBe(false);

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
