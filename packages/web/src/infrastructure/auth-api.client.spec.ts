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

  it("uses a bounded same-origin roster read for an explicitly cancellable Feed view", async () => {
    const controller = new AbortController();
    const fetchFn = answering(200, { activeCharacterId: 91000001, characters: [] });
    expect(await new AuthApiClient(fetchFn).roster(controller.signal)).toMatchObject({
      kind: "ok",
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/v1/sessions/current/characters");
    const init = fetchFn.mock.calls[0]?.[1];
    expect(init).toMatchObject({
      cache: "no-store",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
    });
    controller.abort();
    expect(init?.signal?.aborted).toBe(true);
  });

  it("requires the explicit bound static-map capability and validates online marker snapshots", async () => {
    const base = {
      ...loggedIn,
      rosterAvailable: true,
      selectionGeneration: 0,
      onlineRosterLocationsAvailable: true,
    };
    const unverified = await new AuthApiClient(answering(200, base)).me();
    expect(unverified).toMatchObject({ kind: "ok" });
    if (unverified.kind === "ok")
      expect(unverified.value).not.toHaveProperty("onlineRosterLocationsAvailable");
    const verified = { ...base, staticUniverseMapAvailable: true };
    expect(await new AuthApiClient(answering(200, verified)).me()).toEqual({
      kind: "ok",
      value: verified,
    });

    const marker = { characterId: 90000001, characterName: "Test Pilot", systemId: 30000142 };
    const body = { observedAt: "2026-12-18T12:00:00.000Z", markers: [marker] };
    const fetchFn = answering(200, { ...body, unexpected: "ignored" });
    const controller = new AbortController();
    expect(await new AuthApiClient(fetchFn).onlineRosterLocations(controller.signal)).toEqual({
      kind: "ok",
      value: body,
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/v1/sessions/current/online-locations");
    expect(fetchFn.mock.calls[0]?.[1]?.cache).toBe("no-store");
    expect(fetchFn.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    const evidence = { lastVerifiedSyncAtMs: 1, bridges: [] };
    const verifiedEmpty = { ...body, markers: [{ ...marker, ansiblex: evidence }] };
    expect(
      await new AuthApiClient(answering(200, verifiedEmpty)).onlineRosterLocations(
        controller.signal,
      ),
    ).toEqual({ kind: "ok", value: verifiedEmpty });
    for (const malformedEvidence of [
      { ...evidence, lastVerifiedSyncAtMs: 0 },
      { ...evidence, bridges: [{ from: 20, to: 10 }] },
      {
        ...evidence,
        bridges: [
          { from: 10, to: 20 },
          { from: 10, to: 20 },
        ],
      },
    ]) {
      const response = { ...body, markers: [{ ...marker, ansiblex: malformedEvidence }] };
      expect(
        await new AuthApiClient(answering(200, response)).onlineRosterLocations(controller.signal),
      ).toEqual({ kind: "ok", value: body });
    }
    for (const malformed of [
      { ...body, observedAt: "later" },
      { ...body, markers: [{ ...marker, systemId: 0 }] },
      { ...body, markers: [marker, marker] },
      {
        ...body,
        markers: Array.from({ length: 9 }, (_, i) => ({ ...marker, characterId: i + 1 })),
      },
    ]) {
      expect(
        await new AuthApiClient(answering(200, malformed)).onlineRosterLocations(controller.signal),
      ).toEqual({ kind: "error", code: "internal" });
    }
  });

  it("accepts browser Intel only with separately verified fixture capabilities", async () => {
    const capable = {
      ...loggedIn,
      rosterAvailable: true,
      selectionGeneration: 0,
      staticUniverseMapAvailable: true,
      onlineRosterLocationsAvailable: true,
      sharedSettingsAvailable: true,
      browserIntelAvailable: true,
    };
    expect(await new AuthApiClient(answering(200, capable)).me()).toEqual({
      kind: "ok",
      value: capable,
    });
    for (const missing of [
      { ...capable, browserIntelAvailable: undefined },
      { ...capable, onlineRosterLocationsAvailable: undefined },
      { ...capable, sharedSettingsAvailable: undefined },
      { ...capable, selectionGeneration: undefined },
    ]) {
      const result = await new AuthApiClient(answering(200, missing)).me();
      expect(result.kind).toBe("ok");
      if (result.kind === "ok") expect(result.value).not.toHaveProperty("browserIntelAvailable");
    }
  });

  it("gates auto Ansiblex, validates saved zero status and never reads 202 as success proof", async () => {
    const base = {
      ...loggedIn,
      rosterAvailable: true,
      selectionGeneration: 0,
      autoAnsiblexAvailable: true,
    };
    const denied = await new AuthApiClient(answering(200, base)).me();
    if (denied.kind === "ok") expect(denied.value).not.toHaveProperty("autoAnsiblexAvailable");
    const enabled = { ...base, characterAnsiblexAvailable: true };
    expect(await new AuthApiClient(answering(200, enabled)).me()).toEqual({
      kind: "ok",
      value: enabled,
    });

    const signal = new AbortController().signal;
    const member = {
      characterId: 101,
      characterName: null,
      scopeAvailable: true,
      lastVerified: { at: "2026-12-18T00:00:00.000Z", bridgeCount: 0 },
    };
    const fetchFn = answering(200, { characters: [member] });
    expect(await new AuthApiClient(fetchFn).autoAnsiblexStatus(signal)).toEqual({
      kind: "ok",
      value: { characters: [member] },
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/v1/sessions/current/ansiblex-auto-sync");
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({
      cache: "no-store",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
    });
    const accepted = new AuthApiClient(answering(202, null));
    expect(await accepted.triggerAutoAnsiblex(signal)).toEqual({ kind: "ok", value: undefined });
    expect(await accepted.autoAnsiblexStatus(signal)).toEqual({ kind: "error", code: "internal" });
    expect(
      await new AuthApiClient(answering(200, { characters: [member, member] })).autoAnsiblexStatus(
        signal,
      ),
    ).toEqual({ kind: "error", code: "internal" });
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

  it("preserves generation zero only for a bound supported roster", async () => {
    const body = { ...loggedIn, rosterAvailable: true, selectionGeneration: 0 };
    expect(await new AuthApiClient(answering(200, body)).me()).toEqual({ kind: "ok", value: body });
    for (const bodyWithoutCapability of [
      { ...body, selectionGeneration: -1 },
      { ...body, selectionGeneration: 0.5 },
      { ...body, selectionGeneration: Number.MAX_SAFE_INTEGER + 1 },
      { ...body, selectionGeneration: "0" },
      { ...body, rosterAvailable: undefined },
      { ...body, session: null },
    ]) {
      const result = await new AuthApiClient(answering(200, bodyWithoutCapability)).me();
      expect(result.kind).toBe("ok");
      if (result.kind === "ok") expect(result.value).not.toHaveProperty("selectionGeneration");
    }
  });

  it("validates preview flags independently and never infers them from the generation alone", async () => {
    const base = { ...loggedIn, rosterAvailable: true, selectionGeneration: 0 };
    const inspect = async (body: unknown) => {
      const result = await new AuthApiClient(answering(200, body)).me();
      if (result.kind !== "ok") throw new Error("Fixture /me parse failed");
      return result.value;
    };
    const baseValue = await inspect(base);
    expect(baseValue).not.toHaveProperty("sharedSettingsAvailable");
    expect(baseValue).not.toHaveProperty("characterAnsiblexAvailable");
    expect(baseValue).not.toHaveProperty("staticUniverseMapAvailable");
    expect(baseValue).not.toHaveProperty("latestSnapshotAvailable");
    const settings = await inspect({
      ...base,
      sharedSettingsAvailable: true,
      characterAnsiblexAvailable: "true",
      staticUniverseMapAvailable: "true",
    });
    expect(settings).toHaveProperty("sharedSettingsAvailable", true);
    expect(settings).not.toHaveProperty("characterAnsiblexAvailable");
    expect(settings).not.toHaveProperty("staticUniverseMapAvailable");
    const map = await inspect({ ...base, staticUniverseMapAvailable: true });
    expect(map).toHaveProperty("staticUniverseMapAvailable", true);
    expect(map).not.toHaveProperty("latestSnapshotAvailable");
    const snapshotWithoutMap = await inspect({ ...base, latestSnapshotAvailable: true });
    expect(snapshotWithoutMap).not.toHaveProperty("latestSnapshotAvailable");
    const snapshot = await inspect({
      ...base,
      staticUniverseMapAvailable: true,
      latestSnapshotAvailable: true,
    });
    expect(snapshot).toHaveProperty("latestSnapshotAvailable", true);
    const malformedSnapshot = await inspect({
      ...base,
      staticUniverseMapAvailable: true,
      latestSnapshotAvailable: "true",
    });
    expect(malformedSnapshot).not.toHaveProperty("latestSnapshotAvailable");
    expect(map).not.toHaveProperty("sharedSettingsAvailable");
    expect(map).not.toHaveProperty("characterAnsiblexAvailable");
    const ansiblex = await inspect({
      ...base,
      sharedSettingsAvailable: 1,
      characterAnsiblexAvailable: true,
    });
    expect(ansiblex).not.toHaveProperty("sharedSettingsAvailable");
    expect(ansiblex).toHaveProperty("characterAnsiblexAvailable", true);
    const invalid = await inspect({
      ...base,
      selectionGeneration: -1,
      staticUniverseMapAvailable: true,
      latestSnapshotAvailable: true,
      sharedSettingsAvailable: true,
      characterAnsiblexAvailable: true,
    });
    expect(invalid).not.toHaveProperty("sharedSettingsAvailable");
    expect(invalid).not.toHaveProperty("characterAnsiblexAvailable");
    expect(invalid).not.toHaveProperty("staticUniverseMapAvailable");
    expect(invalid).not.toHaveProperty("latestSnapshotAvailable");
  });

  it.each([
    [204, "selected"],
    [409, "stale"],
    [403, "failed"],
    [503, "failed"],
  ])("sends one same-origin select POST and maps HTTP %s to %s", async (status, outcome) => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status })));
    const input = { characterId: 91000002, generation: 0 };
    expect(await new AuthApiClient(fetchFn).selectCharacter(input)).toBe(outcome);
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(fetchFn).toHaveBeenCalledWith("/api/v1/sessions/current/active-character", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: expect.any(AbortSignal) as AbortSignal,
    });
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
