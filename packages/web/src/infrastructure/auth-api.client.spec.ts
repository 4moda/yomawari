import { describe, expect, it, vi } from "vitest";
import { AuthApiClient } from "./auth-api.client";

function answering(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

const loggedIn = {
  loginAvailable: true,
  session: {
    characterId: 91000001,
    characterName: "Some Pilot",
    scopes: [],
    createdAt: "2026-12-08T12:00:00.000Z",
    expiresAt: "2027-01-07T12:00:00.000Z",
  },
};

describe("AuthApiClient", () => {
  it("asks who is logged in", async () => {
    const fetchFn = answering(200, loggedIn);

    const result = await new AuthApiClient(fetchFn).me();

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current");
    expect(result).toEqual({ kind: "ok", value: loggedIn });
  });

  it("preserves the optional local capability and reads a token-free roster", async () => {
    const me = new AuthApiClient(answering(200, { ...loggedIn, rosterAvailable: true }));
    expect(await me.me()).toMatchObject({ kind: "ok", value: { rosterAvailable: true } });

    const characters = [{ characterId: 91000001, characterName: "Some Pilot" }];
    const fetchFn = answering(200, { activeCharacterId: 91000001, characters });
    const client = new AuthApiClient(fetchFn);
    expect(await client.roster()).toEqual({
      kind: "ok",
      value: { activeCharacterId: 91000001, characters },
    });
    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current/characters", undefined);
  });

  it("starts Add with POST and rejects a malformed absolute redirect response", async () => {
    const redirect = "https://login.eveonline.com/v2/oauth/authorize?state=test";
    const fetchFn = answering(202, { redirect });
    expect(await new AuthApiClient(fetchFn).startAddCharacter()).toEqual({
      kind: "ok",
      value: { redirect },
    });
    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current/characters", { method: "POST" });
    expect(
      await new AuthApiClient(answering(202, { redirect: "/wrong" })).startAddCharacter(),
    ).toEqual({ kind: "error", code: "internal" });
  });

  it("logs out with a DELETE and accepts 204 without a body", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));

    const result = await new AuthApiClient(fetchFn).logout();

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current", { method: "DELETE" });
    expect(result).toEqual({ kind: "ok", value: undefined });
  });

  it("gives the code of an error body", async () => {
    const fetchFn = answering(403, { error: { code: "forbidden", message: "Other origin" } });

    expect(await new AuthApiClient(fetchFn).logout()).toEqual({ kind: "error", code: "forbidden" });
  });

  it.each([
    [
      "a body of another shape",
      200,
      { loginAvailable: true, session: { characterId: "1", characterName: "x" } },
    ],
    ["a failed status without an error body", 502, loggedIn],
  ])("treats %s as internal", async (_name, status, body) => {
    expect(await new AuthApiClient(answering(status, body)).me()).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("treats a failed request as internal", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));

    expect(await new AuthApiClient(fetchFn).me()).toEqual({ kind: "error", code: "internal" });
  });
});
