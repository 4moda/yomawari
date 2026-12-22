import type { AuthSession } from "@yomawari/shared/auth";
import type { IngestEventDto } from "@yomawari/shared/ingest";
import type { IntelReportsResponse } from "@yomawari/shared/intel";
import { describe, expect, it, vi } from "vitest";
import { streamSessionKey } from "../application/activity-api.port";
import { resolveCharacterNames, type ResolvedPilot } from "./character-names.client";
import { createIntelSession, nextIntelSession } from "./intel-session.client";
import { LocalIntelClient } from "./local-intel.client";
import { LocalStandingClient } from "./local-standing.client";

vi.mock("./universe-file.client", () => ({
  UniverseFileClient: class {
    load() {
      return Promise.resolve({ systems: [{ id: 123, name: "Example" }] });
    }
  },
}));
vi.mock("./ship-file.client", () => ({ loadShips: () => Promise.resolve([]) }));
vi.mock("./character-names.client", () => ({
  resolveCharacterNames: vi.fn(() => Promise.resolve(new Map())),
}));

function makeSession(overrides: Partial<AuthSession> = {}): AuthSession {
  return {
    characterId: 1,
    characterName: "Example One",
    scopes: ["scope.a", "scope.b"],
    createdAt: "2026-12-22T00:00:00.000Z",
    expiresAt: "2026-12-22T01:00:00.000Z",
    ...overrides,
  };
}

function makeChatEvent(characterId: number): IngestEventDto {
  return {
    kind: "chat",
    characterId,
    channel: "Intel",
    speaker: "Synthetic Speaker",
    text: "Example +2",
    timestamp: new Date().toISOString(),
  };
}

function makeReports(observedAt = "2026-12-22T00:05:00.000Z"): IntelReportsResponse {
  return { observedAt, personalized: false, reports: [] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeDoubles() {
  const subscribe = vi.fn(() => () => undefined);
  const getRevision = vi.fn(() => 7);
  const standings = {
    setSession: vi.fn(),
    subscribe,
    getRevision,
  };
  const localIntel = {
    setSession: vi.fn(),
    ingest: vi.fn<LocalIntelClient["ingest"]>(() => Promise.resolve()),
    reports: vi.fn<LocalIntelClient["reports"]>(() => Promise.resolve(makeReports())),
  };
  return { standings, localIntel, subscribe, getRevision };
}

describe("nextIntelSession", () => {
  it("ignores repeated logged-out state and identical sessions regardless of scope order", () => {
    expect(nextIntelSession({ owner: null, key: null }, null)).toBeNull();
    const session = makeSession();
    const first = nextIntelSession({ owner: null, key: null }, session);
    expect(first).toEqual({ owner: 1, key: streamSessionKey(session) });
    if (first === null) return;
    expect(
      nextIntelSession(first, makeSession({ scopes: ["scope.b", "scope.a", "scope.a"] })),
    ).toBeNull();
  });

  it("treats same-character re-auth, character switch, and logout as changes", () => {
    const base = makeSession();
    const state = nextIntelSession({ owner: null, key: null }, base);
    expect(state).not.toBeNull();
    if (state === null) return;

    expect(
      nextIntelSession(state, makeSession({ createdAt: "2026-12-22T00:10:00.000Z" })),
    ).not.toBeNull();
    expect(
      nextIntelSession(state, makeSession({ expiresAt: "2026-12-22T02:00:00.000Z" })),
    ).not.toBeNull();
    expect(nextIntelSession(state, makeSession({ scopes: ["scope.a"] }))).not.toBeNull();
    const other = makeSession({ characterId: 2, characterName: "Example Two" });
    expect(nextIntelSession(state, other)).toEqual({
      owner: 2,
      key: streamSessionKey(other),
    });
    expect(nextIntelSession(state, null)).toEqual({ owner: null, key: null });
  });
});

describe("createIntelSession", () => {
  it("preserves state on same-session re-render and wires proof subscription straight through", () => {
    const { standings, localIntel, subscribe, getRevision } = makeDoubles();
    const intelSession = createIntelSession(standings, localIntel);
    const session = makeSession();

    expect(intelSession.setSession(null)).toBe(false);
    expect(standings.setSession).not.toHaveBeenCalled();
    expect(localIntel.setSession).not.toHaveBeenCalled();

    expect(intelSession.setSession(session)).toBe(true);
    expect(intelSession.currentOwner()).toBe(1);
    expect(standings.setSession).toHaveBeenCalledTimes(1);
    expect(standings.setSession).toHaveBeenCalledWith(1, session.createdAt);
    expect(localIntel.setSession).toHaveBeenCalledTimes(1);

    expect(intelSession.setSession(makeSession({ scopes: ["scope.b", "scope.a"] }))).toBe(false);
    expect(standings.setSession).toHaveBeenCalledTimes(1);
    expect(localIntel.setSession).toHaveBeenCalledTimes(1);
    expect(intelSession.intelApi.subscribeToProof).toBe(subscribe);
    expect(intelSession.intelApi.getProofRevision).toBe(getRevision);
  });

  it("resets standings and localIntel on same-character re-auth, switch, and logout", async () => {
    const { standings, localIntel } = makeDoubles();
    const intelSession = createIntelSession(standings, localIntel);
    const first = makeSession();
    const reauthed = makeSession({ createdAt: "2026-12-22T00:15:00.000Z" });
    const other = makeSession({ characterId: 2, characterName: "Example Two" });

    expect(intelSession.setSession(first)).toBe(true);
    expect(intelSession.setSession(reauthed)).toBe(true);
    expect(standings.setSession).toHaveBeenLastCalledWith(1, reauthed.createdAt);
    expect(localIntel.setSession).toHaveBeenCalledTimes(2);

    expect(intelSession.setSession(other)).toBe(true);
    expect(intelSession.currentOwner()).toBe(2);
    expect(standings.setSession).toHaveBeenLastCalledWith(2, other.createdAt);
    expect(localIntel.setSession).toHaveBeenCalledTimes(3);
    expect(await intelSession.ingestApi.post([makeChatEvent(1)], 1)).toEqual({
      kind: "error",
      code: "unauthorized",
    });
    expect(await intelSession.intelApi.reports(10, 1)).toEqual({
      kind: "error",
      code: "unauthorized",
    });
    expect(await intelSession.intelApi.reports(10)).toEqual({
      kind: "error",
      code: "unauthorized",
    });

    expect(intelSession.setSession(null)).toBe(true);
    expect(intelSession.currentOwner()).toBeNull();
    expect(standings.setSession).toHaveBeenLastCalledWith(null, null);
    expect(localIntel.setSession).toHaveBeenCalledTimes(4);
    expect(await intelSession.intelApi.reports(10, 2)).toEqual({
      kind: "error",
      code: "unauthorized",
    });
  });

  it("never leaks delayed resolutions from an old session, even after switching away and back", async () => {
    const { standings, localIntel } = makeDoubles();
    const oldIngest = deferred<void>();
    const oldReports = deferred<IntelReportsResponse>();
    localIntel.ingest.mockReturnValueOnce(oldIngest.promise);
    localIntel.reports.mockReturnValueOnce(oldReports.promise);

    const intelSession = createIntelSession(standings, localIntel);
    const first = makeSession();
    intelSession.setSession(first);

    const pendingIngest = intelSession.ingestApi.post([makeChatEvent(1)], 1);
    const pendingReports = intelSession.intelApi.reports(10, 1);

    intelSession.setSession(makeSession({ characterId: 2, characterName: "Example Two" }));
    intelSession.setSession(first);

    oldIngest.resolve();
    oldReports.resolve(makeReports("2026-12-22T00:00:01.000Z"));

    expect(await pendingIngest).toEqual({ kind: "error", code: "unauthorized" });
    expect(await pendingReports).toEqual({ kind: "error", code: "unauthorized" });
  });

  it("maps delayed rejections after session change to unauthorized and current errors to internal", async () => {
    const { standings, localIntel } = makeDoubles();
    const staleIngest = deferred<void>();
    const staleReports = deferred<IntelReportsResponse>();
    localIntel.ingest
      .mockReturnValueOnce(staleIngest.promise)
      .mockRejectedValueOnce(new Error("boom"));
    localIntel.reports
      .mockReturnValueOnce(staleReports.promise)
      .mockRejectedValueOnce(new Error("boom"));

    const intelSession = createIntelSession(standings, localIntel);
    intelSession.setSession(makeSession());

    const pendingIngest = intelSession.ingestApi.post([makeChatEvent(1)], 1);
    const pendingReports = intelSession.intelApi.reports(10, 1);

    intelSession.setSession(makeSession({ createdAt: "2026-12-22T00:20:00.000Z" }));

    staleIngest.reject(new Error("Intel session changed"));
    staleReports.reject(new Error("Intel session changed"));

    expect(await pendingIngest).toEqual({ kind: "error", code: "unauthorized" });
    expect(await pendingReports).toEqual({ kind: "error", code: "unauthorized" });

    expect(await intelSession.ingestApi.post([makeChatEvent(1)], 1)).toEqual({
      kind: "error",
      code: "internal",
    });
    expect(await intelSession.intelApi.reports(10, 1)).toEqual({
      kind: "error",
      code: "internal",
    });
  });

  it("integrates with LocalStandingClient and LocalIntelClient across session transitions", async () => {
    const standings = new LocalStandingClient();
    let intelSession!: ReturnType<typeof createIntelSession>;
    const localIntel = new LocalIntelClient(() => intelSession.currentOwner(), standings);
    intelSession = createIntelSession(standings, localIntel);

    const first = makeSession();
    intelSession.setSession(first);
    expect(await intelSession.ingestApi.post([makeChatEvent(1)], 1)).toEqual({
      kind: "ok",
      value: { accepted: 1, duplicates: 0, ignored: 0 },
    });

    // Same session keeps existing reports.
    intelSession.setSession(makeSession({ scopes: ["scope.b", "scope.a"] }));
    const kept = await intelSession.intelApi.reports(10, 1);
    expect(kept.kind).toBe("ok");
    if (kept.kind === "ok") expect(kept.value.reports).toHaveLength(1);

    // Same-character re-auth clears previous reports.
    intelSession.setSession(makeSession({ createdAt: "2026-12-22T00:30:00.000Z" }));
    const cleared = await intelSession.intelApi.reports(10, 1);
    expect(cleared.kind).toBe("ok");
    if (cleared.kind === "ok") expect(cleared.value.reports).toHaveLength(0);

    // Delayed ingest started in an earlier session fails as unauthorized and leaves no leak.
    const lookup = deferred<Map<string, ResolvedPilot>>();
    vi.mocked(resolveCharacterNames).mockImplementationOnce(() => lookup.promise);
    const pending = intelSession.ingestApi.post(
      [{ ...makeChatEvent(1), text: "Example Unknown Pilot" }],
      1,
    );
    await vi.waitFor(() => {
      expect(resolveCharacterNames).toHaveBeenCalledTimes(1);
    });
    intelSession.setSession(makeSession({ characterId: 2, characterName: "Example Two" }));
    intelSession.setSession(first);
    lookup.resolve(new Map());

    expect(await pending).toEqual({ kind: "error", code: "unauthorized" });
    const afterSwitchBack = await intelSession.intelApi.reports(10, 1);
    expect(afterSwitchBack.kind).toBe("ok");
    if (afterSwitchBack.kind === "ok") expect(afterSwitchBack.value.reports).toHaveLength(0);

    // Logout blocks access.
    intelSession.setSession(null);
    expect(await intelSession.intelApi.reports(10, 1)).toEqual({
      kind: "error",
      code: "unauthorized",
    });
  });
});
