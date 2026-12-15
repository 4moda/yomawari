import { describe, expect, it, vi } from "vitest";
import { GameClientApiClient } from "./game-client-api.client";

const answering = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));

const request = { characterId: 90000001, systemId: 30000142 };

describe("GameClientApiClient", () => {
  it("asks whether the character is online with a GET", async () => {
    const fetchFn = answering({ online: null });

    expect(await new GameClientApiClient(fetchFn).online(90000001)).toEqual({
      kind: "ok",
      value: { online: null },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/v1/characters/90000001/online-status");
    expect(fetchFn.mock.calls[0]?.[1]?.method).toBeUndefined();
  });

  it("posts a command once, as JSON", async () => {
    const fetchFn = answering({ status: "sent" });
    const client = new GameClientApiClient(fetchFn);

    await client.setWaypoint({ ...request, mode: "destination" });
    await client.showInformation(request);

    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      "/api/v1/characters/90000001/waypoints",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ ...request, mode: "destination" }),
      }),
    );
    expect(fetchFn).toHaveBeenNthCalledWith(
      2,
      "/api/v1/characters/90000001/information-windows",
      expect.objectContaining({ method: "POST", body: JSON.stringify(request) }),
    );
  });

  it("answers unknown, not an error, for a command given up on for time", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.reject(new DOMException("timed out", "TimeoutError")),
    );
    const client = new GameClientApiClient(fetchFn);
    const request = { characterId: 90000001, systemId: 30000142 };
    const unknown = { kind: "ok", value: { status: "unknown" } };

    expect(await client.setWaypoint({ ...request, mode: "waypoint" })).toEqual(unknown);
    expect(await client.showInformation(request)).toEqual(unknown);
    // Asking who is online changes nothing in the game: that one just fails.
    expect(await client.online(90000001)).toEqual({ kind: "error", code: "internal" });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("gives the error's code, or internal for an answer it cannot read", async () => {
    const refused = answering({ error: { code: "unauthorized", message: "no" } }, 401);
    const odd = answering({ status: "maybe" });

    expect(await new GameClientApiClient(refused).showInformation(request)).toEqual({
      kind: "error",
      code: "unauthorized",
    });
    expect(await new GameClientApiClient(odd).showInformation(request)).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
