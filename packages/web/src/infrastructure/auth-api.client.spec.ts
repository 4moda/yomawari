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
  it("passes the initial ticket to the stream once without exposing it in the view", async () => {
    const body = {
      ...loggedIn,
      eventStream: { url: "ws://localhost/", expiresAt: loggedIn.session.expiresAt },
    };
    const api = new AuthApiClient(answering(200, body));
    expect(await api.me()).toEqual({ kind: "ok", value: loggedIn });
    expect(await api.takeInitialStream()?.response.json()).toEqual(body);
    expect(api.takeInitialStream()).toBeUndefined();
  });

  it("asks who is logged in", async () => {
    const fetchFn = answering(200, loggedIn);

    const result = await new AuthApiClient(fetchFn).me();

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current");
    expect(result).toEqual({ kind: "ok", value: loggedIn });
  });

  it("logs out with a DELETE and accepts 204 without a body", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));

    const result = await new AuthApiClient(fetchFn).logout();

    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current", { method: "DELETE" });
    expect(result).toEqual({ kind: "ok", value: undefined });
  });

  it("keeps the analytics ID, and stays usable when it has another shape", async () => {
    const me = (analyticsMeasurementId: unknown) =>
      new AuthApiClient(answering(200, { ...loggedIn, analyticsMeasurementId })).me();
    expect(await me("G-TEST")).toMatchObject({ value: { analyticsMeasurementId: "G-TEST" } });
    expect(await me(1)).toEqual({ kind: "ok", value: loggedIn });
  });

  it("keeps the accepted terms version, also when there is none", async () => {
    for (const acceptedTermsVersion of ["2026-01-01", null]) {
      const body = { ...loggedIn, acceptedTermsVersion };
      expect(await new AuthApiClient(answering(200, body)).me()).toMatchObject({
        value: { acceptedTermsVersion },
      });
    }
  });

  it("accepts the terms and deletes the saved data of the character", async () => {
    const accept = answering(200, {
      version: "2026-01-01",
      acceptedAt: "2026-01-02T00:00:00.000Z",
    });
    expect(await new AuthApiClient(accept).acceptTerms(42, "2026-01-01")).toEqual({
      kind: "ok",
      value: undefined,
    });
    expect(accept).toHaveBeenCalledWith("/api/v1/characters/42/terms-acceptance", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: '{"version":"2026-01-01"}',
    });

    const remove = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    expect((await new AuthApiClient(remove).deleteSavedData(42)).kind).toBe("ok");
    expect(remove).toHaveBeenCalledWith("/api/v1/characters/42/saved-data", { method: "DELETE" });

    const failing = answering(500, { error: { code: "internal", message: "failed" } });
    expect((await new AuthApiClient(failing).deleteSavedData(42)).kind).toBe("error");
  });

  it("reads the added characters, and removes one", async () => {
    const added = { characterId: 42, characterName: "Hauler", scopes: [], loginRequired: true };
    const body = { ...loggedIn, linkedCharacters: [added] };
    expect(await new AuthApiClient(answering(200, body)).me()).toEqual({ kind: "ok", value: body });

    const remove = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    expect((await new AuthApiClient(remove).removeCharacter(42)).kind).toBe("ok");
    expect(remove).toHaveBeenCalledWith("/api/v1/sessions/current/characters/42", {
      method: "DELETE",
    });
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
