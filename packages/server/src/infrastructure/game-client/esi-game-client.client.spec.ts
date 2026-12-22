import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { ESI_TIMEOUT_MS, ESI_USER_AGENT } from "../esi/esi-defaults.client";
import { EsiGameClient, EsiGameClientError } from "./esi-game-client.client";

const jita = toSystemId(30000142);
const pilot = toCharacterId(90000001);

/** Answers every request with `response`; nothing reaches ESI. */
function fakeEsi(response: () => Response) {
  return vi.fn<typeof fetch>(() => Promise.resolve(response()));
}

const sent = () => new Response(null, { status: 204 });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EsiGameClient", () => {
  it("sets the destination, or adds a waypoint at the end", async () => {
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
    const fetchFn = fakeEsi(sent);
    const client = new EsiGameClient(fetchFn);

    await client.setWaypoint(jita, true, "access-1");
    await client.setWaypoint(jita, false, "access-1");

    const base = "https://esi.evetech.net/latest/ui/autopilot/waypoint/?add_to_beginning=false";
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      `${base}&clear_other_waypoints=true&destination_id=30000142`,
      `${base}&clear_other_waypoints=false&destination_id=30000142`,
    ]);
    expect(timeoutSpy).toHaveBeenCalledTimes(2);
    expect(timeoutSpy).toHaveBeenNthCalledWith(1, ESI_TIMEOUT_MS);
    expect(timeoutSpy).toHaveBeenNthCalledWith(2, ESI_TIMEOUT_MS);
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      signal: timeoutController.signal,
      headers: {
        Accept: "application/json",
        Authorization: "Bearer access-1",
        "User-Agent": ESI_USER_AGENT,
      },
    });
  });

  it("propagates timeouts without retrying or leaking the token", async () => {
    const timedOut = new DOMException("Timed out", "TimeoutError");
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValueOnce(timedOut);

    const failure = new EsiGameClient(fetchFn).setWaypoint(jita, true, "secret-token");

    await expect(failure).rejects.toBe(timedOut);
    await expect(failure).rejects.not.toThrow(/secret-token/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("opens the information window", async () => {
    const fetchFn = fakeEsi(sent);

    await new EsiGameClient(fetchFn).openInformation(jita, "access-1");

    expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
      "https://esi.evetech.net/latest/ui/openwindow/information/?target_id=30000142",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("rejects without the token in the message, and does not try again", async () => {
    const fetchFn = fakeEsi(() => new Response("{}", { status: 502 }));
    const failure = new EsiGameClient(fetchFn).setWaypoint(jita, true, "secret-token");

    await expect(failure).rejects.toThrow(EsiGameClientError);
    await expect(failure).rejects.not.toThrow(/secret-token/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("remembers the online state until ESI's Expires, at most a minute", async () => {
    let now = Date.parse("2026-12-14T12:00:00Z");
    const fetchFn = fakeEsi(
      () =>
        new Response('{"online":true}', {
          headers: { expires: "Mon, 14 Dec 2026 18:00:00 GMT" },
        }),
    );
    const client = new EsiGameClient(fetchFn, () => new Date(now));

    expect(await client.isOnline(pilot, "access-1")).toBe(true);
    now += 59_000;
    expect(await client.isOnline(pilot, "access-1")).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    now += 2_000;
    await client.isOnline(pilot, "access-1");
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(
      "https://esi.evetech.net/latest/characters/90000001/online/",
    );
  });
});
