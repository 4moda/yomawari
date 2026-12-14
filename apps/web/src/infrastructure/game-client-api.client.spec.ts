import { describe, expect, it, vi } from "vitest";
import { GameClientApiClient } from "./game-client-api.client";

const answering = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));

const request = { characterId: 90000001, systemId: 30000142 };

describe("GameClientApiClient", () => {
  it("asks whether the character is online with a GET", async () => {
    const fetchFn = answering({ online: null });

    expect(await new GameClientApiClient(fetchFn).online()).toEqual({
      kind: "ok",
      value: { online: null },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/game/online");
    expect(fetchFn.mock.calls[0]?.[1]?.method).toBeUndefined();
  });

  it("posts a command once, as JSON", async () => {
    const fetchFn = answering({ status: "sent" });
    const client = new GameClientApiClient(fetchFn);

    await client.setWaypoint({ ...request, mode: "destination" });
    await client.showInformation(request);

    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      "/api/game/waypoint",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ ...request, mode: "destination" }),
      }),
    );
    expect(fetchFn).toHaveBeenNthCalledWith(
      2,
      "/api/game/information",
      expect.objectContaining({ method: "POST", body: JSON.stringify(request) }),
    );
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
