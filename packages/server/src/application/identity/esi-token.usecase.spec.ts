import { describe, expect, it, vi } from "vitest";
import { Container } from "../../di/container";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  startSession,
  toSessionId,
  type Session,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import {
  ACCESS_TOKEN_REFRESH_MARGIN_MS,
  ESI_TOKEN_USECASE_TOKEN,
  EsiTokenUseCase,
  MAX_CACHED_ACCESS_TOKENS,
  MAX_REJECTED_REFRESH_MARKERS,
} from "./esi-token.usecase";
import {
  EVE_SSO_TOKEN,
  SsoInvalidGrantError,
  type EveSso,
  type SsoRefreshedToken,
} from "./eve-sso.port";
import { SESSION_REPOSITORY_TOKEN, type SessionRepository } from "./session-repository.port";

const SESSION_ID = toSessionId("session-1");
const OTHER_SESSION_ID = toSessionId("session-2");
const CREATED_AT = new Date("2026-12-07T12:00:00Z");
const DURING = new Date("2026-12-08T12:00:00Z");
const EXPIRED = new Date("2027-01-06T12:00:00Z"); // 30 days after CREATED_AT
const cacheSessionId = (index: number): SessionId => toSessionId(`cache-${String(index)}`);

function makeSession(overrides: Partial<Session> = {}): Session {
  return startSession({
    id: SESSION_ID,
    characterId: toCharacterId(90000001),
    characterName: "Test Pilot",
    scopes: ["esi-characters.read_contacts.v1"],
    refreshToken: "refresh-1",
    createdAt: CREATED_AT,
    ...overrides,
  });
}

function fakeSessions(initial: readonly Session[] = [makeSession()]): SessionRepository & {
  saved: Map<SessionId, Session>;
  versions: Map<SessionId, number>;
  putSpy: ReturnType<typeof vi.fn<SessionRepository["put"]>>;
  putIfVersionSpy: ReturnType<typeof vi.fn<SessionRepository["putIfVersion"]>>;
  deleteSpy: ReturnType<typeof vi.fn<SessionRepository["delete"]>>;
} {
  const saved = new Map<SessionId, Session>(initial.map((s) => [s.id, s]));
  const versions = new Map<SessionId, number>(initial.map((s) => [s.id, 1]));
  const putSpy = vi.fn<SessionRepository["put"]>((s) => {
    saved.set(s.id, s);
    versions.set(s.id, (versions.get(s.id) ?? 0) + 1);
    return Promise.resolve();
  });
  const putIfVersionSpy = vi.fn<SessionRepository["putIfVersion"]>((s, expectedVersion) => {
    if (!saved.has(s.id) || versions.get(s.id) !== expectedVersion) {
      return Promise.resolve({ kind: "conflict" });
    }
    const version = expectedVersion + 1;
    saved.set(s.id, s);
    versions.set(s.id, version);
    return Promise.resolve({ kind: "updated", version });
  });
  const deleteSpy = vi.fn<SessionRepository["delete"]>((id) => {
    saved.delete(id);
    versions.delete(id);
    return Promise.resolve();
  });
  return {
    saved,
    versions,
    putSpy,
    putIfVersionSpy,
    deleteSpy,
    getMetadata: () => Promise.reject(new Error("not used")),
    idsOf: () => Promise.reject(new Error("not used")),
    forgetIds: () => Promise.reject(new Error("not used")),
    takeForLogout: () => Promise.reject(new Error("not used")),
    get: (id) => Promise.resolve(saved.get(id) ?? null),
    getVersioned: (id) => {
      const found = saved.get(id);
      const version = versions.get(id);
      return Promise.resolve(
        found !== undefined && version !== undefined ? { session: found, version } : null,
      );
    },
    put: putSpy,
    putIfVersion: putIfVersionSpy,
    delete: deleteSpy,
  };
}

function fakeSso(refresh: EveSso["refresh"]): EveSso {
  return {
    startLogin: () => ({ url: "", state: "", codeVerifier: "" }),
    exchangeCode: () => Promise.reject(new Error("not used")),
    refresh,
    revoke: () => Promise.resolve(),
  };
}

function refreshedToken(overrides: Partial<SsoRefreshedToken> = {}): SsoRefreshedToken {
  return {
    characterId: toCharacterId(90000001),
    accessToken: "access-1",
    expiresAt: new Date(DURING.getTime() + 20 * 60 * 1000),
    scopes: ["esi-characters.read_contacts.v1"],
    refreshToken: "refresh-1",
    ...overrides,
  };
}

describe("EsiTokenUseCase", () => {
  it("resolves through the DI container via its token", () => {
    const container = new Container();
    container.register(SESSION_REPOSITORY_TOKEN, { useValue: fakeSessions() });
    container.register(EVE_SSO_TOKEN, { useValue: null });
    container.register(ESI_TOKEN_USECASE_TOKEN, { useClass: EsiTokenUseCase });

    expect(container.resolve(ESI_TOKEN_USECASE_TOKEN)).toBeInstanceOf(EsiTokenUseCase);
  });

  it("refreshes the token, caches it until within 60s of expiry, and refreshes again after", async () => {
    let now = new Date(DURING);
    const sessions = fakeSessions();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockResolvedValueOnce(
        refreshedToken({
          accessToken: "access-1",
          expiresAt: new Date(DURING.getTime() + 5 * 60 * 1000),
        }),
      )
      .mockResolvedValueOnce(
        refreshedToken({
          accessToken: "access-2",
          expiresAt: new Date(DURING.getTime() + 25 * 60 * 1000),
        }),
      );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => now);

    const first = await useCase.getAccessToken(SESSION_ID);
    expect(first).toEqual({
      accessToken: "access-1",
      scopes: ["esi-characters.read_contacts.v1"],
      characterId: toCharacterId(90000001),
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(sessions.putSpy).not.toHaveBeenCalled();
    expect(sessions.putIfVersionSpy).not.toHaveBeenCalled();

    // Still >= 60s remaining: served from cache without calling CCP.
    now = new Date(DURING.getTime() + 5 * 60 * 1000 - ACCESS_TOKEN_REFRESH_MARGIN_MS);
    expect(await useCase.getAccessToken(SESSION_ID)).toEqual(first);
    expect(refresh).toHaveBeenCalledTimes(1);

    // Less than 60s remaining: refreshes again.
    now = new Date(DURING.getTime() + 5 * 60 * 1000 - ACCESS_TOKEN_REFRESH_MARGIN_MS + 1);
    expect(await useCase.getAccessToken(SESSION_ID)).toEqual({
      accessToken: "access-2",
      scopes: ["esi-characters.read_contacts.v1"],
      characterId: toCharacterId(90000001),
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("retains recently used access tokens and refreshes the least recently used entry after capacity", async () => {
    const all = Array.from({ length: MAX_CACHED_ACCESS_TOKENS + 1 }, (_, index) =>
      makeSession({ id: cacheSessionId(index) }),
    );
    const refresh = vi.fn<EveSso["refresh"]>().mockResolvedValue(refreshedToken());
    const useCase = new EsiTokenUseCase(fakeSessions(all), fakeSso(refresh), () => DURING);
    for (const { id } of all.slice(0, -1)) await useCase.getAccessToken(id);

    // Touch the oldest before inserting one more. The next-oldest must be the one to miss.
    await useCase.getAccessToken(cacheSessionId(0));
    expect(refresh).toHaveBeenCalledTimes(MAX_CACHED_ACCESS_TOKENS);
    await useCase.getAccessToken(cacheSessionId(MAX_CACHED_ACCESS_TOKENS));
    await useCase.getAccessToken(cacheSessionId(0));
    expect(refresh).toHaveBeenCalledTimes(MAX_CACHED_ACCESS_TOKENS + 1);
    await useCase.getAccessToken(cacheSessionId(1));
    expect(refresh).toHaveBeenCalledTimes(MAX_CACHED_ACCESS_TOKENS + 2);
  });

  it("prunes an unrelated expired access token before evicting a usable entry", async () => {
    let now = new Date(DURING);
    const all = Array.from({ length: MAX_CACHED_ACCESS_TOKENS + 1 }, (_, index) =>
      makeSession({
        id: cacheSessionId(index),
        refreshToken: index === 1 ? "short-lived" : "refresh-1",
      }),
    );
    const refresh = vi.fn<EveSso["refresh"]>((refreshToken) =>
      Promise.resolve(
        refreshedToken({
          refreshToken,
          expiresAt: new Date(
            now.getTime() + (refreshToken === "short-lived" ? 120_000 : 1_200_000),
          ),
        }),
      ),
    );
    const useCase = new EsiTokenUseCase(fakeSessions(all), fakeSso(refresh), () => now);
    for (const { id } of all.slice(0, -1)) await useCase.getAccessToken(id);

    // The second entry expires, but the older first entry is still usable.
    now = new Date(DURING.getTime() + 120_000);
    await useCase.getAccessToken(cacheSessionId(MAX_CACHED_ACCESS_TOKENS));
    await useCase.getAccessToken(cacheSessionId(0));
    expect(refresh).toHaveBeenCalledTimes(MAX_CACHED_ACCESS_TOKENS + 1);
    await useCase.getAccessToken(cacheSessionId(1));
    expect(refresh).toHaveBeenCalledTimes(MAX_CACHED_ACCESS_TOKENS + 2);
  });

  it("persists a rotated refresh token and updated scopes back to the session repository", async () => {
    const sessions = fakeSessions();
    const refresh = vi.fn<EveSso["refresh"]>().mockResolvedValue(
      refreshedToken({
        accessToken: "access-2",
        refreshToken: "refresh-rotated",
        scopes: ["esi-characters.read_contacts.v1", "esi-corporations.read_contacts.v1"],
      }),
    );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    const result = await useCase.getAccessToken(SESSION_ID);

    expect(result).toEqual({
      accessToken: "access-2",
      scopes: ["esi-characters.read_contacts.v1", "esi-corporations.read_contacts.v1"],
      characterId: toCharacterId(90000001),
    });
    expect(sessions.putSpy).not.toHaveBeenCalled();
    expect(sessions.putIfVersionSpy).toHaveBeenCalledTimes(1);
    expect(sessions.putIfVersionSpy).toHaveBeenCalledWith(expect.anything(), 1);
    expect(sessions.versions.get(SESSION_ID)).toBe(2);
    expect(sessions.saved.get(SESSION_ID)).toMatchObject({
      refreshToken: "refresh-rotated",
      scopes: ["esi-characters.read_contacts.v1", "esi-corporations.read_contacts.v1"],
    });
  });

  it("keeps the existing refresh token when CCP returns refreshToken: null", async () => {
    const sessions = fakeSessions();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockResolvedValue(refreshedToken({ refreshToken: null }));
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    await useCase.getAccessToken(SESSION_ID);

    expect(sessions.putSpy).not.toHaveBeenCalled();
    expect(sessions.putIfVersionSpy).not.toHaveBeenCalled();
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-1");
  });

  it("serializes concurrent refreshes for the same session so CCP is called once", async () => {
    const sessions = fakeSessions();
    let resolveRefresh!: (token: SsoRefreshedToken) => void;
    const refresh = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    const p1 = useCase.getAccessToken(SESSION_ID);
    const p2 = useCase.getAccessToken(SESSION_ID);
    const p3 = useCase.getAccessToken(SESSION_ID);

    // Wait a tick for sessions.get to resolve before finishing the SSO refresh.
    await Promise.resolve();
    resolveRefresh(refreshedToken({ accessToken: "shared-access", refreshToken: "refresh-2" }));

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
    expect(r1?.accessToken).toBe("shared-access");
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-2");
  });

  it("refreshes different sessions independently without blocking each other", async () => {
    const sessions = fakeSessions([
      makeSession({ id: SESSION_ID, characterId: toCharacterId(1), refreshToken: "r-1" }),
      makeSession({ id: OTHER_SESSION_ID, characterId: toCharacterId(2), refreshToken: "r-2" }),
    ]);
    const refresh = vi.fn<EveSso["refresh"]>((token) =>
      Promise.resolve(
        refreshedToken({
          characterId: toCharacterId(token === "r-1" ? 1 : 2),
          accessToken: `access-for-${token}`,
          refreshToken: token,
        }),
      ),
    );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    const [a, b] = await Promise.all([
      useCase.getAccessToken(SESSION_ID),
      useCase.getAccessToken(OTHER_SESSION_ID),
    ]);

    expect(refresh).toHaveBeenCalledTimes(2);
    expect(a).toMatchObject({ accessToken: "access-for-r-1", characterId: toCharacterId(1) });
    expect(b).toMatchObject({ accessToken: "access-for-r-2", characterId: toCharacterId(2) });
  });

  it("cleans up the in-flight entry after a failed refresh so a later attempt can succeed", async () => {
    const sessions = fakeSessions();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockRejectedValueOnce(new Error("transient 502"))
      .mockResolvedValueOnce(refreshedToken({ accessToken: "recovered" }));
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    await expect(useCase.getAccessToken(SESSION_ID)).rejects.toThrow("transient 502");
    expect(await useCase.getAccessToken(SESSION_ID)).toMatchObject({ accessToken: "recovered" });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("stops retrying a refresh token CCP rejected without clearing the stored row", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sessions = fakeSessions();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockRejectedValue(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(sessions.putSpy).not.toHaveBeenCalled();
    expect(sessions.putIfVersionSpy).not.toHaveBeenCalled();
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-1");
    expect(sessions.versions.get(SESSION_ID)).toBe(1);
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("does not bring back a session logged out while CCP refused its token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sessions = fakeSessions();
    const refresh: EveSso["refresh"] = async () => {
      await sessions.delete(SESSION_ID);
      throw new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)");
    };
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(sessions.putSpy).not.toHaveBeenCalled();
    expect(sessions.putIfVersionSpy).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("returns null when SSO is absent, the session is missing, or has no refresh token", async () => {
    const sessions = fakeSessions([
      makeSession({ id: SESSION_ID, refreshToken: null }),
      makeSession({ id: OTHER_SESSION_ID, refreshToken: "refresh-2" }),
    ]);
    const refresh = vi.fn<EveSso["refresh"]>();

    expect(
      await new EsiTokenUseCase(sessions, null, () => DURING).getAccessToken(OTHER_SESSION_ID),
    ).toBeNull();
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);
    expect(await useCase.getAccessToken(toSessionId("missing"))).toBeNull();
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("deletes an expired session and returns null without calling EVE SSO", async () => {
    const sessions = fakeSessions();
    const refresh = vi.fn<EveSso["refresh"]>();
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => EXPIRED);

    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(sessions.deleteSpy).toHaveBeenCalledWith(SESSION_ID);
    expect(sessions.saved.has(SESSION_ID)).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("evicts cached tokens and ignores an in-flight refresh that was evicted mid-flight", async () => {
    const sessions = fakeSessions();
    let resolveRefresh!: (token: SsoRefreshedToken) => void;
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockResolvedValueOnce(refreshedToken({ accessToken: "first" }))
      .mockImplementationOnce(
        () =>
          new Promise<SsoRefreshedToken>((resolve) => {
            resolveRefresh = resolve;
          }),
      );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    expect((await useCase.getAccessToken(SESSION_ID))?.accessToken).toBe("first");

    // Evict cached token -> forces a new refresh.
    useCase.evict(SESSION_ID);
    const inflight = useCase.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Evict again while the second refresh is in flight (e.g. concurrent logout).
    useCase.evict(SESSION_ID);
    resolveRefresh(refreshedToken({ accessToken: "stale", refreshToken: "rotated-stale" }));

    expect(await inflight).toBeNull();
    expect(sessions.putSpy).not.toHaveBeenCalled();
    expect(sessions.putIfVersionSpy).not.toHaveBeenCalled();
  });

  it("rejects without persisting or caching when the refreshed JWT belongs to another character", async () => {
    const sessions = fakeSessions();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockResolvedValueOnce(
        refreshedToken({
          characterId: toCharacterId(99999999),
          accessToken: "wrong-character-token",
          refreshToken: "rotated-wrong",
        }),
      )
      .mockResolvedValueOnce(refreshedToken({ accessToken: "valid-token" }));
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    await expect(useCase.getAccessToken(SESSION_ID)).rejects.toThrow(
      "Refreshed token character 99999999 does not match session character 90000001",
    );
    expect(sessions.putSpy).not.toHaveBeenCalled();
    expect(sessions.putIfVersionSpy).not.toHaveBeenCalled();
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-1");

    // Nothing was cached from the rejected refresh, so a subsequent valid refresh runs cleanly.
    expect(await useCase.getAccessToken(SESSION_ID)).toMatchObject({ accessToken: "valid-token" });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("does not resurrect a session that was deleted from the repository during sso.refresh", async () => {
    const sessions = fakeSessions();
    let resolveRefresh!: (token: SsoRefreshedToken) => void;
    const refresh = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    const inflight = useCase.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Concurrent logout deletes the session without evict() being called.
    await sessions.delete(SESSION_ID);
    resolveRefresh(refreshedToken({ accessToken: "late-access", refreshToken: "rotated-late" }));

    expect(await inflight).toBeNull();
    expect(sessions.putSpy).not.toHaveBeenCalled();
    expect(sessions.saved.has(SESSION_ID)).toBe(false);
    // Nothing was cached either.
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
  });

  it("deletes the written session if evict is called while putIfVersion is awaiting", async () => {
    const sessions = fakeSessions();
    let resolvePut!: () => void;
    let putStarted!: () => void;
    const putStartedPromise = new Promise<void>((resolve) => {
      putStarted = resolve;
    });
    const slowPutIfVersion = vi.fn<SessionRepository["putIfVersion"]>(
      async (s, expectedVersion) => {
        const result = await sessions.putIfVersion(s, expectedVersion);
        putStarted();
        await new Promise<void>((resolve) => {
          resolvePut = resolve;
        });
        return result;
      },
    );
    const repo: SessionRepository = {
      getMetadata: (id) => sessions.getMetadata(id),
      idsOf: () => Promise.reject(new Error("not used")),
      forgetIds: () => Promise.reject(new Error("not used")),
      takeForLogout: (id) => sessions.takeForLogout(id),
      get: (id) => sessions.get(id),
      getVersioned: (id) => sessions.getVersioned(id),
      put: (s) => sessions.put(s),
      putIfVersion: slowPutIfVersion,
      delete: (id) => sessions.delete(id),
    };
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockResolvedValue(refreshedToken({ accessToken: "access-2", refreshToken: "refresh-2" }));
    const useCase = new EsiTokenUseCase(repo, fakeSso(refresh), () => DURING);

    const inflight = useCase.getAccessToken(SESSION_ID);
    await putStartedPromise;

    // Logout evicts the session while the rotated session write is still in flight.
    useCase.evict(SESSION_ID);
    resolvePut();

    expect(await inflight).toBeNull();
    expect(sessions.deleteSpy).toHaveBeenCalledWith(SESSION_ID);
    expect(sessions.saved.has(SESSION_ID)).toBe(false);
  });

  it("recovers from invalid_grant when a concurrent instance rotated the refresh token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sessions = fakeSessions();
    let resolveFirst!: (token: SsoRefreshedToken) => void;
    let rejectSecond!: (error: Error) => void;
    const refreshA = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const refreshB = vi
      .fn<EveSso["refresh"]>()
      .mockImplementationOnce(
        () =>
          new Promise<SsoRefreshedToken>((_resolve, reject) => {
            rejectSecond = reject;
          }),
      )
      .mockResolvedValueOnce(
        refreshedToken({ accessToken: "access-b-retried", refreshToken: "refresh-3" }),
      );
    const instanceA = new EsiTokenUseCase(sessions, fakeSso(refreshA), () => DURING);
    const instanceB = new EsiTokenUseCase(sessions, fakeSso(refreshB), () => DURING);

    const pA = instanceA.getAccessToken(SESSION_ID);
    const pB = instanceB.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Instance A rotates refresh-1 -> refresh-2 (v1 -> v2).
    resolveFirst(refreshedToken({ accessToken: "access-a", refreshToken: "refresh-2" }));
    expect(await pA).toMatchObject({ accessToken: "access-a" });
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-2");
    expect(sessions.versions.get(SESSION_ID)).toBe(2);

    // Instance B gets invalid_grant for stale refresh-1, re-reads refresh-2, and retries once.
    rejectSecond(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    expect(await pB).toMatchObject({ accessToken: "access-b-retried" });
    expect(refreshB).toHaveBeenNthCalledWith(1, "refresh-1");
    expect(refreshB).toHaveBeenNthCalledWith(2, "refresh-2");
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-3");
    expect(sessions.versions.get(SESSION_ID)).toBe(3);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("keeps the winning rotated refresh token when a concurrent instance hits a CAS conflict", async () => {
    const sessions = fakeSessions();
    let resolveA!: (token: SsoRefreshedToken) => void;
    let resolveB!: (token: SsoRefreshedToken) => void;
    const refreshA = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveA = resolve;
        }),
    );
    const refreshB = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveB = resolve;
        }),
    );
    const instanceA = new EsiTokenUseCase(sessions, fakeSso(refreshA), () => DURING);
    const instanceB = new EsiTokenUseCase(sessions, fakeSso(refreshB), () => DURING);

    const pA = instanceA.getAccessToken(SESSION_ID);
    const pB = instanceB.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Instance A commits refresh-2 at v1 -> v2.
    resolveA(refreshedToken({ accessToken: "access-a", refreshToken: "refresh-2" }));
    expect(await pA).toMatchObject({ accessToken: "access-a" });

    // Instance B also got a valid access token from CCP, but its CAS at v1 conflicts.
    resolveB(refreshedToken({ accessToken: "access-b", refreshToken: "refresh-older-race" }));
    expect(await pB).toMatchObject({ accessToken: "access-b" });

    // Store keeps Instance A's refresh-2 (v2), never overwritten by Instance B.
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-2");
    expect(sessions.versions.get(SESSION_ID)).toBe(2);
  });

  it("preserves a delayed winner rotation when another instance hits invalid_grant before winner persistence", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sessions = fakeSessions();
    let winnerReachedWrite!: () => void;
    const winnerWritePaused = new Promise<void>((resolve) => {
      winnerReachedWrite = resolve;
    });
    let releaseWinnerWrite!: () => void;
    const winnerRepo: SessionRepository = {
      getMetadata: (id) => sessions.getMetadata(id),
      idsOf: () => Promise.reject(new Error("not used")),
      forgetIds: () => Promise.reject(new Error("not used")),
      takeForLogout: (id) => sessions.takeForLogout(id),
      get: (id) => sessions.get(id),
      getVersioned: (id) => sessions.getVersioned(id),
      put: (s) => sessions.put(s),
      putIfVersion: async (s, expectedVersion) => {
        winnerReachedWrite();
        await new Promise<void>((resolve) => {
          releaseWinnerWrite = resolve;
        });
        return sessions.putIfVersion(s, expectedVersion);
      },
      delete: (id) => sessions.delete(id),
    };

    let resolveA!: (token: SsoRefreshedToken) => void;
    let rejectB!: (error: Error) => void;
    const refreshA = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveA = resolve;
        }),
    );
    const refreshB = vi
      .fn<EveSso["refresh"]>()
      .mockImplementationOnce(
        () =>
          new Promise<SsoRefreshedToken>((_resolve, reject) => {
            rejectB = reject;
          }),
      )
      .mockResolvedValueOnce(
        refreshedToken({ accessToken: "access-b-recovered", refreshToken: "refresh-3" }),
      );
    const instanceA = new EsiTokenUseCase(winnerRepo, fakeSso(refreshA), () => DURING);
    const instanceB = new EsiTokenUseCase(sessions, fakeSso(refreshB), () => DURING);

    const pA = instanceA.getAccessToken(SESSION_ID);
    const pB = instanceB.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Instance A rotates refresh-1 -> refresh-2 upstream, but pauses right before persisting to store.
    resolveA(refreshedToken({ accessToken: "access-a", refreshToken: "refresh-2" }));
    await winnerWritePaused;

    // Instance B gets invalid_grant for refresh-1 and sees the old store state (v1, refresh-1)
    // BEFORE A writes. B must NOT destructively clear the row.
    rejectB(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    expect(await pB).toBeNull();
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-1");
    expect(sessions.versions.get(SESSION_ID)).toBe(1);
    expect(sessions.putIfVersionSpy).not.toHaveBeenCalled();

    // Repeated call on B while A is still delayed does not hit CCP again.
    expect(await instanceB.getAccessToken(SESSION_ID)).toBeNull();
    expect(refreshB).toHaveBeenCalledTimes(1);

    // Instance A now commits refresh-2 (v1 -> v2) without conflict; refresh-2 is NOT stranded.
    releaseWinnerWrite();
    expect(await pA).toMatchObject({ accessToken: "access-a" });
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-2");
    expect(sessions.versions.get(SESSION_ID)).toBe(2);

    // Next call on B observes refresh-2, clears its stale rejection marker, and recovers.
    expect(await instanceB.getAccessToken(SESSION_ID)).toMatchObject({
      accessToken: "access-b-recovered",
    });
    expect(refreshB).toHaveBeenNthCalledWith(1, "refresh-1");
    expect(refreshB).toHaveBeenNthCalledWith(2, "refresh-2");
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-3");
    expect(sessions.versions.get(SESSION_ID)).toBe(3);
    warn.mockRestore();
  });

  it("bounds invalid_grant retries and stops retrying if CCP also rejects the rotated token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sessions = fakeSessions();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockImplementationOnce(async () => {
        // Simulate another instance rotating refresh-1 -> refresh-2 before CCP rejects refresh-1.
        await sessions.putIfVersion(makeSession({ refreshToken: "refresh-2" }), 1);
        throw new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)");
      })
      .mockRejectedValueOnce(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenNthCalledWith(1, "refresh-1");
    expect(refresh).toHaveBeenNthCalledWith(2, "refresh-2");
    // Does not destructively clear refresh-2, yet remembers it as rejected in this instance.
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-2");
    expect(sessions.versions.get(SESSION_ID)).toBe(2);
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("handles concurrent genuine revocation across two instances with bounded CCP calls", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sessions = fakeSessions();
    let rejectA!: (error: Error) => void;
    let rejectB!: (error: Error) => void;
    const refreshA = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((_resolve, reject) => {
          rejectA = reject;
        }),
    );
    const refreshB = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((_resolve, reject) => {
          rejectB = reject;
        }),
    );
    const instanceA = new EsiTokenUseCase(sessions, fakeSso(refreshA), () => DURING);
    const instanceB = new EsiTokenUseCase(sessions, fakeSso(refreshB), () => DURING);

    const pA = instanceA.getAccessToken(SESSION_ID);
    const pB = instanceB.getAccessToken(SESSION_ID);
    await Promise.resolve();

    rejectA(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    expect(await pA).toBeNull();
    rejectB(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    expect(await pB).toBeNull();

    // Neither instance clears the store row, and neither retries the rejected token again.
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBe("refresh-1");
    expect(sessions.versions.get(SESSION_ID)).toBe(1);
    expect(await instanceA.getAccessToken(SESSION_ID)).toBeNull();
    expect(await instanceB.getAccessToken(SESSION_ID)).toBeNull();
    expect(refreshA).toHaveBeenCalledTimes(1);
    expect(refreshB).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("does not serve or cache a CAS-loser token with scopes wider than the latest stored session", async () => {
    const sessions = fakeSessions([
      makeSession({
        scopes: ["esi-characters.read_contacts.v1", "esi-location.read_location.v1"],
      }),
    ]);
    let resolveA!: (token: SsoRefreshedToken) => void;
    let resolveB!: (token: SsoRefreshedToken) => void;
    const refreshA = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveA = resolve;
        }),
    );
    const refreshB = vi
      .fn<EveSso["refresh"]>()
      .mockImplementationOnce(
        () =>
          new Promise<SsoRefreshedToken>((resolve) => {
            resolveB = resolve;
          }),
      )
      .mockResolvedValueOnce(
        refreshedToken({
          accessToken: "access-b-narrow",
          refreshToken: "refresh-3",
          scopes: ["esi-characters.read_contacts.v1"],
        }),
      );
    const instanceA = new EsiTokenUseCase(sessions, fakeSso(refreshA), () => DURING);
    const instanceB = new EsiTokenUseCase(sessions, fakeSso(refreshB), () => DURING);

    const pA = instanceA.getAccessToken(SESSION_ID);
    const pB = instanceB.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Instance A commits narrowed scopes alongside rotation (v1 -> v2).
    resolveA(
      refreshedToken({
        accessToken: "access-a-narrow",
        refreshToken: "refresh-2",
        scopes: ["esi-characters.read_contacts.v1"],
      }),
    );
    expect(await pA).toMatchObject({
      accessToken: "access-a-narrow",
      scopes: ["esi-characters.read_contacts.v1"],
    });

    // Instance B loses CAS with a token carrying the stale wider scope set: must return null.
    resolveB(
      refreshedToken({
        accessToken: "access-b-stale-wide",
        refreshToken: "refresh-stale",
        scopes: ["esi-characters.read_contacts.v1", "esi-location.read_location.v1"],
      }),
    );
    expect(await pB).toBeNull();
    expect(sessions.saved.get(SESSION_ID)).toMatchObject({
      refreshToken: "refresh-2",
      scopes: ["esi-characters.read_contacts.v1"],
    });

    // Nothing stale was cached: a follow-up call on B refreshes with refresh-2.
    expect(await instanceB.getAccessToken(SESSION_ID)).toMatchObject({
      accessToken: "access-b-narrow",
      scopes: ["esi-characters.read_contacts.v1"],
    });
    expect(refreshB).toHaveBeenNthCalledWith(2, "refresh-2");
  });

  it("does not publish expanded scopes when CAS conflicts with a concurrent update", async () => {
    const sessions = fakeSessions([makeSession({ scopes: ["esi-characters.read_contacts.v1"] })]);
    let resolveA!: (token: SsoRefreshedToken) => void;
    let resolveB!: (token: SsoRefreshedToken) => void;
    const refreshA = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveA = resolve;
        }),
    );
    const refreshB = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveB = resolve;
        }),
    );
    const instanceA = new EsiTokenUseCase(sessions, fakeSso(refreshA), () => DURING);
    const instanceB = new EsiTokenUseCase(sessions, fakeSso(refreshB), () => DURING);

    const pA = instanceA.getAccessToken(SESSION_ID);
    const pB = instanceB.getAccessToken(SESSION_ID);
    await Promise.resolve();

    resolveA(
      refreshedToken({
        accessToken: "access-a",
        refreshToken: "refresh-2",
        scopes: ["esi-characters.read_contacts.v1"],
      }),
    );
    expect(await pA).toMatchObject({ accessToken: "access-a" });

    // Instance B attempts to publish an expanded scope, loses CAS, and must not serve it.
    resolveB(
      refreshedToken({
        accessToken: "access-b-expanded",
        refreshToken: "refresh-b",
        scopes: ["esi-characters.read_contacts.v1", "esi-ui.write_waypoint.v1"],
      }),
    );
    expect(await pB).toBeNull();
    expect(sessions.saved.get(SESSION_ID)?.scopes).toEqual(["esi-characters.read_contacts.v1"]);
  });

  it("returns null without caching when another writer narrows scopes during a no-rotation refresh", async () => {
    const sessions = fakeSessions([
      makeSession({
        scopes: ["esi-characters.read_contacts.v1", "esi-location.read_location.v1"],
      }),
    ]);
    let resolveRefresh!: (token: SsoRefreshedToken) => void;
    const refresh = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    const inflight = useCase.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Another writer narrows the stored session scopes while refresh is in flight.
    await sessions.putIfVersion(makeSession({ scopes: ["esi-characters.read_contacts.v1"] }), 1);
    resolveRefresh(
      refreshedToken({
        accessToken: "stale-wide-access",
        refreshToken: "refresh-1",
        scopes: ["esi-characters.read_contacts.v1", "esi-location.read_location.v1"],
      }),
    );

    expect(await inflight).toBeNull();
    expect(sessions.saved.get(SESSION_ID)?.scopes).toEqual(["esi-characters.read_contacts.v1"]);
  });

  it("does not undo an independent revocation when a concurrent refresh finishes", async () => {
    const sessions = fakeSessions();
    let resolveRefresh!: (token: SsoRefreshedToken) => void;
    const refresh = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    const inflight = useCase.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Genuine independent revocation sets refreshToken to null (v1 -> v2).
    await sessions.putIfVersion(makeSession({ refreshToken: null }), 1);
    resolveRefresh(refreshedToken({ accessToken: "late-access", refreshToken: "refresh-2" }));

    expect(await inflight).toBeNull();
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBeNull();
    expect(sessions.versions.get(SESSION_ID)).toBe(2);
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("returns null without caching if another instance clears the refresh token during a no-rotation refresh", async () => {
    const sessions = fakeSessions();
    let resolveRefresh!: (token: SsoRefreshedToken) => void;
    const refresh = vi.fn<EveSso["refresh"]>(
      () =>
        new Promise<SsoRefreshedToken>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    const inflight = useCase.getAccessToken(SESSION_ID);
    await Promise.resolve();

    // Another instance revoked/dropped the refresh token while our refresh was in flight.
    await sessions.putIfVersion(makeSession({ refreshToken: null }), 1);
    resolveRefresh(refreshedToken({ accessToken: "stale-access", refreshToken: "refresh-1" }));

    expect(await inflight).toBeNull();
    expect(sessions.saved.get(SESSION_ID)?.refreshToken).toBeNull();
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("caps rejected-refresh markers and rechecks upstream once after an oldest marker is evicted", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const total = MAX_REJECTED_REFRESH_MARKERS + 1;
    const allSessions = Array.from({ length: total }, (_, index) =>
      makeSession({
        id: toSessionId(`session-${String(index)}`),
        refreshToken: `refresh-${String(index)}`,
      }),
    );
    const sessions = fakeSessions(allSessions);
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockRejectedValue(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    // Fill the marker table past capacity: session-0 is evicted when the last session is recorded.
    for (const session of allSessions) {
      expect(await useCase.getAccessToken(session.id)).toBeNull();
    }
    expect(refresh).toHaveBeenCalledTimes(total);

    const firstId = toSessionId("session-0");
    const lastId = toSessionId(`session-${String(total - 1)}`);
    // The newest session is still suppressed without calling CCP again.
    expect(await useCase.getAccessToken(lastId)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(total);

    // The evicted oldest session rechecks CCP once and is suppressed again afterwards.
    expect(await useCase.getAccessToken(firstId)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(total + 1);
    expect(await useCase.getAccessToken(firstId)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(total + 1);
    warn.mockRestore();
  });

  it("prunes expired rejected-refresh markers before evicting active markers", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let now = new Date(DURING);
    const expiringId = toSessionId("session-expiring");
    const expiringSession = makeSession({
      id: expiringId,
      refreshToken: "refresh-expiring",
      createdAt: new Date(DURING.getTime() - 30 * 24 * 60 * 60 * 1000 + 1_000),
    });
    const activeSessions = Array.from({ length: MAX_REJECTED_REFRESH_MARKERS }, (_, index) =>
      makeSession({
        id: toSessionId(`session-active-${String(index)}`),
        refreshToken: `refresh-active-${String(index)}`,
      }),
    );
    const sessions = fakeSessions([expiringSession, ...activeSessions]);
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockRejectedValue(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => now);

    // Fill capacity with expiringSession (oldest) + first MAX_REJECTED_REFRESH_MARKERS - 1 active.
    expect(await useCase.getAccessToken(expiringId)).toBeNull();
    for (const session of activeSessions.slice(0, MAX_REJECTED_REFRESH_MARKERS - 1)) {
      expect(await useCase.getAccessToken(session.id)).toBeNull();
    }
    expect(refresh).toHaveBeenCalledTimes(MAX_REJECTED_REFRESH_MARKERS);

    // Advance past expiringSession's expiry; active sessions remain valid.
    now = new Date(DURING.getTime() + 1_000);
    const firstActiveId = toSessionId("session-active-0");
    const lastActiveId = toSessionId(`session-active-${String(MAX_REJECTED_REFRESH_MARKERS - 1)}`);
    // Recording one more active session prunes expiringSession instead of evicting firstActiveId.
    expect(await useCase.getAccessToken(lastActiveId)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(MAX_REJECTED_REFRESH_MARKERS + 1);

    // firstActiveId is still suppressed (was not evicted).
    expect(await useCase.getAccessToken(firstActiveId)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(MAX_REJECTED_REFRESH_MARKERS + 1);
    warn.mockRestore();
  });

  it("rechecks upstream once when a rejected session advances to a new storage version", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sessions = fakeSessions();
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockRejectedValue(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);

    // Another writer advances the storage version (e.g. scope update) without rotating the token.
    await sessions.putIfVersion(makeSession({ scopes: [] }), 1);
    expect(sessions.versions.get(SESSION_ID)).toBe(2);

    // New version rechecks upstream once and records version 2 as rejected.
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("logs only fixed diagnostic metadata and never raw error messages or tokens on invalid_grant", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const refreshTokenSentinel = "SENTINEL_REFRESH_TOKEN_777";
    const errorMessageSentinel = "SENTINEL_INVALID_GRANT_MSG_888";
    const sessions = fakeSessions([makeSession({ refreshToken: refreshTokenSentinel })]);
    const refresh = vi
      .fn<EveSso["refresh"]>()
      .mockRejectedValue(
        new SsoInvalidGrantError(`${errorMessageSentinel} token=${refreshTokenSentinel}`),
      );
    const useCase = new EsiTokenUseCase(sessions, fakeSso(refresh), () => DURING);

    expect(await useCase.getAccessToken(SESSION_ID)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const args = warn.mock.calls[0] ?? [];
    expect(args).toEqual([
      "EVE SSO refresh token rejected (event=esi_token_refresh_rejected, reason=invalid_grant, characterId=90000001)",
    ]);
    for (const arg of args) {
      expect(arg).not.toBeInstanceOf(Error);
    }
    const serialized = JSON.stringify(args);
    expect(serialized).not.toContain(errorMessageSentinel);
    expect(serialized).not.toContain(refreshTokenSentinel);
    warn.mockRestore();
  });
});
