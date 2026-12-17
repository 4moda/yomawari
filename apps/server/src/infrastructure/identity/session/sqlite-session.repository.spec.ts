import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { createSession, toSessionId, type Session } from "@yomawari/domain/identity/session.entity";
import { EsiTokenUseCase } from "../../../application/identity/esi-token.usecase";
import {
  SsoInvalidGrantError,
  type EveSso,
  type SsoRefreshedToken,
} from "../../../application/identity/eve-sso.port";
import type { SessionRepository } from "../../../application/identity/session-repository.port";
import { SessionUseCase } from "../../../application/identity/session.usecase";
import { MemorySessionRepository } from "./memory-session.repository";
import { SqliteSessionRepository } from "./sqlite-session.repository";

function session(id: string, overrides: Partial<Session> = {}): Session {
  return createSession({
    id: toSessionId(id),
    characterId: toCharacterId(90000001),
    characterName: "Test Pilot",
    refreshToken: `refresh-${id}`,
    scopes: ["esi-location.read_location.v1"],
    createdAt: new Date("2026-12-07T12:00:00Z"),
    expiresAt: new Date("2027-01-06T12:00:00Z"),
    ...overrides,
  });
}

/** Before every session in these specs ends, so the SQLite store keeps them all. */
const now = () => new Date("2026-12-07T13:00:00Z");

describe.each<[string, () => SessionRepository]>([
  ["memory", () => new MemorySessionRepository()],
  ["sqlite", () => new SqliteSessionRepository(new DatabaseSync(":memory:"), now)],
])("SessionRepository parity (%s)", (_kind, createStore) => {
  it("gives null for a key it does not have", async () => {
    const store = createStore();

    expect(await store.get(toSessionId("missing"))).toBeNull();
    expect(await store.getVersioned(toSessionId("missing"))).toBeNull();
  });

  it("gives back the session and version 1 after initial put", async () => {
    const store = createStore();
    await store.put(session("a"));
    await store.put(session("b", { characterName: "Other Pilot", scopes: [], refreshToken: null }));

    expect(await store.get(toSessionId("a"))).toEqual(session("a"));
    expect(await store.getVersioned(toSessionId("a"))).toEqual({
      session: session("a"),
      version: 1,
    });
    expect(await store.getVersioned(toSessionId("b"))).toEqual({
      session: session("b", { characterName: "Other Pilot", scopes: [], refreshToken: null }),
      version: 1,
    });
  });

  it("replaces the session under the same key and advances its version on unconditional put", async () => {
    const store = createStore();
    await store.put(session("a"));
    await store.put(session("a", { refreshToken: "rotated" }));

    expect(await store.getVersioned(toSessionId("a"))).toEqual({
      session: session("a", { refreshToken: "rotated" }),
      version: 2,
    });
    // Stale version 1 cannot overwrite after unconditional put (prevents ABA).
    expect(await store.putIfVersion(session("a", { refreshToken: "stale" }), 1)).toEqual({
      kind: "conflict",
    });
  });

  it("updates conditionally only when expectedVersion matches and leaves store untouched on conflict", async () => {
    const store = createStore();
    const id = toSessionId("a");
    await store.put(session("a", { refreshToken: "r1" }));

    expect(await store.putIfVersion(session("a", { refreshToken: "r2" }), 1)).toEqual({
      kind: "updated",
      version: 2,
    });
    expect(await store.putIfVersion(session("a", { refreshToken: "r-stale" }), 1)).toEqual({
      kind: "conflict",
    });
    expect(await store.putIfVersion(session("a", { refreshToken: "r-future" }), 3)).toEqual({
      kind: "conflict",
    });
    expect(await store.getVersioned(id)).toEqual({
      session: session("a", { refreshToken: "r2" }),
      version: 2,
    });

    expect(await store.putIfVersion(session("a", { refreshToken: null }), 2)).toEqual({
      kind: "updated",
      version: 3,
    });
    expect(await store.getVersioned(id)).toEqual({
      session: session("a", { refreshToken: null }),
      version: 3,
    });
  });

  it("returns conflict and never resurrects a missing or deleted session on putIfVersion", async () => {
    const store = createStore();
    const id = toSessionId("a");
    expect(await store.putIfVersion(session("a"), 1)).toEqual({ kind: "conflict" });

    await store.put(session("a"));
    await store.delete(id);
    expect(await store.putIfVersion(session("a", { refreshToken: "late" }), 1)).toEqual({
      kind: "conflict",
    });
    expect(await store.getVersioned(id)).toBeNull();
  });

  it("returns conflict for non-positive or non-integer expectedVersion values", async () => {
    const store = createStore();
    await store.put(session("a"));

    for (const badVersion of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(await store.putIfVersion(session("a", { refreshToken: "bad" }), badVersion)).toEqual({
        kind: "conflict",
      });
    }
    expect(await store.getVersioned(toSessionId("a"))).toEqual({
      session: session("a"),
      version: 1,
    });
  });

  it("deletes a session, and deleting a missing one is not an error", async () => {
    const store = createStore();
    await store.put(session("a"));
    await store.delete(toSessionId("a"));
    await store.delete(toSessionId("missing"));

    expect(await store.get(toSessionId("a"))).toBeNull();
  });

  it("handles overlapping refresh rotation, revocation, and logout races identically", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const store = createStore();
      const id = toSessionId("race-session");
      await store.put(session("race-session", { refreshToken: "r1" }));

      const makeSso = (refresh: EveSso["refresh"]): EveSso => ({
        startLogin: () => ({ url: "", state: "", codeVerifier: "" }),
        exchangeCode: () => Promise.reject(new Error("not used")),
        refresh,
        revoke: () => Promise.resolve(),
      });
      const tokenOf = (accessToken: string, refreshToken: string): SsoRefreshedToken => ({
        characterId: toCharacterId(90000001),
        accessToken,
        expiresAt: new Date(now().getTime() + 20 * 60 * 1000),
        scopes: ["esi-location.read_location.v1"],
        refreshToken,
      });

      // 1. Overlapping multi-instance rotation + invalid_grant recovery.
      let resolveA!: (token: SsoRefreshedToken) => void;
      let rejectB!: (error: Error) => void;
      const instanceA = new EsiTokenUseCase(
        store,
        makeSso(
          () =>
            new Promise<SsoRefreshedToken>((resolve) => {
              resolveA = resolve;
            }),
        ),
        now,
      );
      const instanceB = new EsiTokenUseCase(
        store,
        makeSso(
          vi
            .fn<EveSso["refresh"]>()
            .mockImplementationOnce(
              () =>
                new Promise<SsoRefreshedToken>((_resolve, reject) => {
                  rejectB = reject;
                }),
            )
            .mockResolvedValueOnce(tokenOf("access-b-2", "r3")),
        ),
        now,
      );

      const pA = instanceA.getAccessToken(id);
      const pB = instanceB.getAccessToken(id);
      await Promise.resolve();
      resolveA(tokenOf("access-a", "r2"));
      expect(await pA).toMatchObject({ accessToken: "access-a" });
      rejectB(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
      expect(await pB).toMatchObject({ accessToken: "access-b-2" });
      expect(await store.getVersioned(id)).toMatchObject({
        version: 3,
        session: { refreshToken: "r3" },
      });

      // 2. Reverse ordering: B hits invalid_grant before A persists its rotated refresh token.
      let resolveDelayedA!: (token: SsoRefreshedToken) => void;
      let rejectEarlyB!: (error: Error) => void;
      const delayedA = new EsiTokenUseCase(
        store,
        makeSso(
          () =>
            new Promise<SsoRefreshedToken>((resolve) => {
              resolveDelayedA = resolve;
            }),
        ),
        now,
      );
      const earlyBRefresh = vi
        .fn<EveSso["refresh"]>()
        .mockImplementationOnce(
          () =>
            new Promise<SsoRefreshedToken>((_resolve, reject) => {
              rejectEarlyB = reject;
            }),
        )
        .mockResolvedValueOnce(tokenOf("access-b-4", "r5"));
      const earlyB = new EsiTokenUseCase(store, makeSso(earlyBRefresh), now);

      const pDelayedA = delayedA.getAccessToken(id);
      const pEarlyB = earlyB.getAccessToken(id);
      await Promise.resolve();
      rejectEarlyB(new SsoInvalidGrantError("EVE SSO answered 400 (invalid_grant)"));
      expect(await pEarlyB).toBeNull();
      // Store still holds r3 at v3 so delayedA's rotation r3 -> r4 can commit cleanly.
      expect(await store.getVersioned(id)).toMatchObject({
        version: 3,
        session: { refreshToken: "r3" },
      });
      resolveDelayedA(tokenOf("access-a-4", "r4"));
      expect(await pDelayedA).toMatchObject({ accessToken: "access-a-4" });
      expect(await store.getVersioned(id)).toMatchObject({
        version: 4,
        session: { refreshToken: "r4" },
      });
      // Next call on earlyB recovers using r4.
      expect(await earlyB.getAccessToken(id)).toMatchObject({ accessToken: "access-b-4" });
      expect(await store.getVersioned(id)).toMatchObject({
        version: 5,
        session: { refreshToken: "r5" },
      });

      // 3. Overlapping refresh + SessionUseCase.logOut never resurrects the session.
      let resolveLate!: (token: SsoRefreshedToken) => void;
      const lateRefresher = new EsiTokenUseCase(
        store,
        makeSso(
          () =>
            new Promise<SsoRefreshedToken>((resolve) => {
              resolveLate = resolve;
            }),
        ),
        now,
      );
      const sessionUseCase = new SessionUseCase(
        store,
        { newSecret: () => "unused", idOf: () => id },
        makeSso(() => Promise.reject(new Error("not used"))),
        null, // Simulates logout arriving on another instance without local evict().
        now,
      );

      const pLate = lateRefresher.getAccessToken(id);
      await Promise.resolve();
      await sessionUseCase.logOut("secret");
      resolveLate(tokenOf("late-access", "r6"));
      expect(await pLate).toBeNull();
      expect(await store.getVersioned(id)).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("SqliteSessionRepository", () => {
  let folder: string | null = null;

  afterEach(async () => {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
    folder = null;
  });

  it("keeps the sessions and their versions in the database file", async () => {
    folder = await mkdtemp(join(tmpdir(), "yomawari-"));
    const path = join(folder, "test.sqlite");
    const first = new DatabaseSync(path);
    const firstStore = new SqliteSessionRepository(first, now);
    await firstStore.put(session("a"));
    await firstStore.putIfVersion(session("a", { refreshToken: "rotated" }), 1);
    first.close();

    const second = new DatabaseSync(path);
    const found = await new SqliteSessionRepository(second, now).getVersioned(toSessionId("a"));
    second.close();

    expect(found).toEqual({
      session: session("a", { refreshToken: "rotated" }),
      version: 2,
    });
  });

  it("preserves active sessions in-place when upgrading a pre-versioning table", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      shape INTEGER NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER
    )`);
    const existing = session("legacy");
    db.prepare("INSERT INTO sessions (id, shape, body, expires_at) VALUES (?, ?, ?, ?)").run(
      existing.id,
      1,
      JSON.stringify({
        characterId: existing.characterId,
        characterName: existing.characterName,
        refreshToken: existing.refreshToken,
        scopes: [...existing.scopes],
        createdAt: existing.createdAt.toISOString(),
        expiresAt: existing.expiresAt.toISOString(),
      }),
      existing.expiresAt.getTime(),
    );

    const store = new SqliteSessionRepository(db, now);
    expect(await store.getVersioned(existing.id)).toEqual({ session: existing, version: 1 });
    expect(await store.putIfVersion(session("legacy", { refreshToken: "rotated" }), 1)).toEqual({
      kind: "updated",
      version: 2,
    });
    expect(await store.getVersioned(existing.id)).toEqual({
      session: session("legacy", { refreshToken: "rotated" }),
      version: 2,
    });
  });

  it("drops expired sessions when it saves one", async () => {
    const store = new SqliteSessionRepository(new DatabaseSync(":memory:"), now);
    await store.put(session("old", { expiresAt: new Date("2026-12-07T13:00:00Z") }));
    await store.put(session("new"));

    expect(await store.get(toSessionId("old"))).toBeNull();
    expect(await store.get(toSessionId("new"))).toEqual(session("new"));
  });

  it("reads a row of another shape as no session and refuses conditional update on it", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSessionRepository(db, now);
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES ('a', 0, '{}', NULL, 1)",
    ).run();

    expect(await store.get(toSessionId("a"))).toBeNull();
    expect(await store.getVersioned(toSessionId("a"))).toBeNull();
    expect(await store.putIfVersion(session("a"), 1)).toEqual({ kind: "conflict" });
  });

  it("throws for a row of the current shape that is not a valid session", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSessionRepository(db, now);
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES ('a', 1, '{}', NULL, 1)",
    ).run();

    await expect(store.get(toSessionId("a"))).rejects.toThrow();
    await expect(store.getVersioned(toSessionId("a"))).rejects.toThrow();
  });
});
