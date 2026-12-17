import { describe, expect, it, vi } from "vitest";
import { GameClientApiClient } from "./game-client-api.client";

const answering = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));

const characterId = 90000001;
const request = { systemId: 30000142 };

describe("GameClientApiClient", () => {
  it("asks whether the character is online with a GET", async () => {
    const fetchFn = answering({ online: null });

    expect(await new GameClientApiClient(fetchFn).online(characterId)).toEqual({
      kind: "ok",
      value: { online: null },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/v1/characters/90000001/online-status");
    expect(fetchFn.mock.calls[0]?.[1]?.method).toBeUndefined();
  });

  it("posts a command once, as JSON, accepting 202", async () => {
    const fetchFn = answering({ status: "sent" }, 202);
    const client = new GameClientApiClient(fetchFn);

    expect(await client.setWaypoint(characterId, { ...request, mode: "destination" })).toEqual({
      kind: "ok",
      value: { status: "sent" },
    });
    expect(await client.showInformation(characterId, request)).toEqual({
      kind: "ok",
      value: { status: "sent" },
    });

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
    const unknown = { kind: "ok", value: { status: "unknown" } };

    expect(await client.setWaypoint(characterId, { ...request, mode: "waypoint" })).toEqual(
      unknown,
    );
    expect(await client.showInformation(characterId, request)).toEqual(unknown);
    // Asking who is online changes nothing in the game: that one just fails.
    expect(await client.online(characterId)).toEqual({ kind: "error", code: "internal" });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("gives the error's code and reason, or internal for an answer it cannot read", async () => {
    const refused = answering({ error: { code: "unauthorized", message: "no" } }, 401);
    const missingScope = answering(
      { error: { code: "forbidden", message: "missing", reason: "scopeMissing" } },
      403,
    );
    const odd = answering({ status: "maybe" });

    expect(await new GameClientApiClient(refused).showInformation(characterId, request)).toEqual({
      kind: "error",
      code: "unauthorized",
    });
    expect(
      await new GameClientApiClient(missingScope).showInformation(characterId, request),
    ).toEqual({
      kind: "error",
      code: "forbidden",
      reason: "scopeMissing",
    });
    expect(await new GameClientApiClient(odd).showInformation(characterId, request)).toEqual({
      kind: "error",
      code: "internal",
    });
  });
});
