import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  createSession,
  createSessionMetadata,
  toSessionId,
  type Session,
} from "@yomawari/shared/domain/identity/session.entity";
import { EsiTokenUseCase } from "../../../application/identity/esi-token.usecase";
import {
  SsoInvalidGrantError,
  type EveSso,
  type SsoRefreshedToken,
} from "../../../application/identity/eve-sso.port";
import type { RefreshTokenProtector } from "../../../application/identity/refresh-token-protector.port";
import type { SessionRepository } from "../../../application/identity/session-repository.port";
import { SessionUseCase } from "../../../application/identity/session.usecase";
import { UnencryptedLocalRefreshTokenProtector } from "../unencrypted-refresh-token-protector.client";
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

/** Reversible synthetic test protector (not cryptographic) to exercise the async port seam. */
function createSyntheticProtector(): {
  protector: RefreshTokenProtector;
  protect: ReturnType<typeof vi.fn<(plaintext: string) => Promise<string>>>;
  unprotect: ReturnType<typeof vi.fn<(stored: string) => Promise<string>>>;
} {
  const prefix = "protected::";
  const protect = vi.fn(async (plaintext: string) => {
    await Promise.resolve();
    return `${prefix}${Buffer.from(plaintext, "utf8").toString("base64url")}`;
  });
  const unprotect = vi.fn(async (stored: string) => {
    await Promise.resolve();
    if (!stored.startsWith(prefix)) {
      throw new Error("Stored refresh token is not in the expected protected format");
    }
    return Buffer.from(stored.slice(prefix.length), "base64url").toString("utf8");
  });
  return { protector: { protect, unprotect }, protect, unprotect };
}

/** Builds a synthetic adapter error carrying a sentinel across message, stack, cause, and props. */
function createLeakyError(sentinel: string): Error {
  const inner = new Error(`inner-cause:${sentinel}`);
  inner.stack = `Error: inner-stack:${sentinel}\n    at fakeAdapter (${sentinel}:1:1)`;
  const outer = new Error(`adapter-failed:${sentinel}`, { cause: inner }) as Error & {
    rawPayload?: string;
  };
  outer.stack = `Error: outer-stack:${sentinel}\n    at fakeAdapter (${sentinel}:2:2)`;
  outer.rawPayload = `extra:${sentinel}`;
  return outer;
}

/** Verifies an outward error is a fixed safe Error with no cause or sentinel in loggable forms. */
function expectSanitizedError(
  error: unknown,
  expectedMessage: string,
  sentinels: readonly string[],
): void {
  expect(error).toBeInstanceOf(Error);
  const err = error as Error & { cause?: unknown };
  expect(err.message).toBe(expectedMessage);
  expect(err.cause).toBeUndefined();
  expect(Object.keys(err)).toEqual([]);

  const loggable = inspect(err, { depth: null, showHidden: true });
  const serialized = JSON.stringify(err, Object.getOwnPropertyNames(err));
  for (const sentinel of sentinels) {
    expect(loggable).not.toContain(sentinel);
    expect(serialized).not.toContain(sentinel);
  }
}

describe.each<[string, () => SessionRepository]>([
  ["memory", () => new MemorySessionRepository()],
  [
    "sqlite-local-unencrypted",
    () =>
      new SqliteSessionRepository(
        new DatabaseSync(":memory:"),
        new UnencryptedLocalRefreshTokenProtector(),
        now,
      ),
  ],
  [
    "sqlite-synthetic-protected",
    () =>
      new SqliteSessionRepository(
        new DatabaseSync(":memory:"),
        createSyntheticProtector().protector,
        now,
      ),
  ],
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
      await vi.waitFor(() => {
        expect(resolveA).toBeDefined();
        expect(rejectB).toBeDefined();
      });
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
      await vi.waitFor(() => {
        expect(resolveDelayedA).toBeDefined();
        expect(rejectEarlyB).toBeDefined();
      });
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
        null,
        now,
      );

      const pLate = lateRefresher.getAccessToken(id);
      await vi.waitFor(() => {
        expect(resolveLate).toBeDefined();
      });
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
  it("reads secret-free metadata and takes the exact removed session before decrypting it", async () => {
    using db = new DatabaseSync(":memory:");
    const { protector, unprotect } = createSyntheticProtector();
    const repo = new SqliteSessionRepository(db, protector, now);
    const original = session("first");
    const rotated = session("first", { refreshToken: "rotated" });
    await repo.put(original);
    expect(await repo.putIfVersion(rotated, 1)).toEqual({ kind: "updated", version: 2 });
    expect(await repo.getMetadata(original.id)).toEqual(createSessionMetadata(rotated));
    const read = await repo.takeForLogout(original.id);
    expect(await repo.getMetadata(original.id)).toBeNull();
    expect(await repo.putIfVersion(original, 2)).toEqual({ kind: "conflict" });
    expect(unprotect).not.toHaveBeenCalled();
    if (read === null) throw new Error("Expected removed session");
    expect(await read()).toBe("rotated");
    expect(await repo.takeForLogout(original.id)).toBeNull();
  });

  let folder: string | null = null;

  afterEach(async () => {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
    folder = null;
  });

  it("keeps the sessions and their versions in the database file", async () => {
    folder = await mkdtemp(join(tmpdir(), "yomawari-"));
    const path = join(folder, "test.sqlite");
    const first = new DatabaseSync(path);
    const firstStore = new SqliteSessionRepository(
      first,
      new UnencryptedLocalRefreshTokenProtector(),
      now,
    );
    await firstStore.put(session("a"));
    await firstStore.putIfVersion(session("a", { refreshToken: "rotated" }), 1);
    first.close();

    const second = new DatabaseSync(path);
    const found = await new SqliteSessionRepository(
      second,
      new UnencryptedLocalRefreshTokenProtector(),
      now,
    ).getVersioned(toSessionId("a"));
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

    const store = new SqliteSessionRepository(db, new UnencryptedLocalRefreshTokenProtector(), now);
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
    const store = new SqliteSessionRepository(
      new DatabaseSync(":memory:"),
      new UnencryptedLocalRefreshTokenProtector(),
      now,
    );
    await store.put(session("old", { expiresAt: new Date("2026-12-07T13:00:00Z") }));
    await store.put(session("new"));

    expect(await store.get(toSessionId("old"))).toBeNull();
    expect(await store.get(toSessionId("new"))).toEqual(session("new"));
  });

  it("reads a row of another shape as no session and refuses conditional update on it", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSessionRepository(db, new UnencryptedLocalRefreshTokenProtector(), now);
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES ('a', 0, '{}', NULL, 1)",
    ).run();

    expect(await store.get(toSessionId("a"))).toBeNull();
    expect(await store.getVersioned(toSessionId("a"))).toBeNull();
    expect(await store.putIfVersion(session("a"), 1)).toEqual({ kind: "conflict" });
  });

  it("throws a fixed safe error without leaking raw body snippets for malformed or invalid stored rows", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSessionRepository(db, new UnencryptedLocalRefreshTokenProtector(), now);
    const jsonSentinel = "SENTINEL_MALFORMED_JSON_SECRET_98765";
    const schemaSentinel = "SENTINEL_INVALID_SCHEMA_SECRET_54321";

    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES (?, 1, ?, NULL, 1)",
    ).run("empty-obj", "{}");
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES (?, 1, ?, NULL, 1)",
    ).run("bad-json-prefix", `${jsonSentinel} not-json`);
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES (?, 1, ?, NULL, 1)",
    ).run("bad-json-truncated", `{"refreshToken":"${jsonSentinel}"`);
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES (?, 1, ?, NULL, 1)",
    ).run(
      "bad-schema",
      JSON.stringify({
        characterId: "not-a-number",
        characterName: schemaSentinel,
        refreshToken: schemaSentinel,
      }),
    );

    for (const id of ["empty-obj", "bad-json-prefix", "bad-json-truncated", "bad-schema"]) {
      const getError = await store.get(toSessionId(id)).catch((error: unknown) => error);
      expectSanitizedError(getError, "Stored session body is invalid", [
        jsonSentinel,
        schemaSentinel,
      ]);

      const versionedError = await store
        .getVersioned(toSessionId(id))
        .catch((error: unknown) => error);
      expectSanitizedError(versionedError, "Stored session body is invalid", [
        jsonSentinel,
        schemaSentinel,
      ]);
    }
  });

  it("calls protect on put/putIfVersion and unprotect on get/getVersioned without persisting plaintext", async () => {
    const db = new DatabaseSync(":memory:");
    const { protector, protect, unprotect } = createSyntheticProtector();
    const store = new SqliteSessionRepository(db, protector, now);
    const secret1 = "secret-refresh-token-v1";
    const secret2 = "secret-refresh-token-v2";

    await store.put(session("a", { refreshToken: secret1 }));
    expect(protect).toHaveBeenCalledTimes(1);
    expect(protect).toHaveBeenLastCalledWith(secret1);

    const rawAfterPut = db.prepare("SELECT body FROM sessions WHERE id = ?").get("a") as {
      body: string;
    };
    expect(rawAfterPut.body).not.toContain(secret1);
    expect(JSON.parse(rawAfterPut.body)).toMatchObject({
      refreshToken: expect.stringMatching(/^protected::/) as string,
    });

    expect(await store.get(toSessionId("a"))).toEqual(session("a", { refreshToken: secret1 }));
    expect(unprotect).toHaveBeenCalledTimes(1);

    expect(await store.putIfVersion(session("a", { refreshToken: secret2 }), 1)).toEqual({
      kind: "updated",
      version: 2,
    });
    expect(protect).toHaveBeenCalledTimes(2);
    expect(protect).toHaveBeenLastCalledWith(secret2);

    const rawAfterCas = db.prepare("SELECT body FROM sessions WHERE id = ?").get("a") as {
      body: string;
    };
    expect(rawAfterCas.body).not.toContain(secret2);
    expect(rawAfterCas.body).not.toContain(secret1);

    expect(await store.getVersioned(toSessionId("a"))).toEqual({
      session: session("a", { refreshToken: secret2 }),
      version: 2,
    });
    expect(unprotect).toHaveBeenCalledTimes(2);
  });

  it("never invokes the protector when refreshToken is null or expectedVersion is invalid", async () => {
    const db = new DatabaseSync(":memory:");
    const { protector, protect, unprotect } = createSyntheticProtector();
    const store = new SqliteSessionRepository(db, protector, now);

    await store.put(session("null-session", { refreshToken: null }));
    expect(await store.get(toSessionId("null-session"))).toEqual(
      session("null-session", { refreshToken: null }),
    );
    expect(await store.getVersioned(toSessionId("null-session"))).toEqual({
      session: session("null-session", { refreshToken: null }),
      version: 1,
    });
    expect(
      await store.putIfVersion(
        session("null-session", { characterName: "Renamed Pilot", refreshToken: null }),
        1,
      ),
    ).toEqual({ kind: "updated", version: 2 });
    expect(
      await store.putIfVersion(session("null-session", { refreshToken: "should-not-run" }), 0),
    ).toEqual({ kind: "conflict" });

    expect(protect).not.toHaveBeenCalled();
    expect(unprotect).not.toHaveBeenCalled();
  });

  it("fails closed without plaintext fallback or secret leakage when protect or unprotect fails", async () => {
    const db = new DatabaseSync(":memory:");
    const { protector, protect, unprotect } = createSyntheticProtector();
    const store = new SqliteSessionRepository(db, protector, now);
    const initialSecret = "secret-initial-token";
    const failingSecret = "secret-must-never-leak";

    await store.put(session("expired", { expiresAt: new Date("2026-12-07T13:00:00Z") }));
    await store.put(session("a", { refreshToken: initialSecret }));
    // Re-insert expired row to verify failed put does not even run expiry cleanup.
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES (?, 1, ?, ?, 1)",
    ).run(
      "expired",
      JSON.stringify({
        characterId: 90000001,
        characterName: "Expired",
        refreshToken: null,
        scopes: [],
        createdAt: "2026-12-07T12:00:00.000Z",
        expiresAt: "2026-12-07T13:00:00.000Z",
      }),
      new Date("2026-12-07T13:00:00Z").getTime(),
    );

    const protectSentinel = "SENTINEL_PROTECT_ERR_11111";
    const syncProtectSentinel = "SENTINEL_SYNC_PROTECT_ERR_22222";
    const unprotectSentinel = "SENTINEL_UNPROTECT_ERR_33333";
    const malformedResultSentinel = "SENTINEL_MALFORMED_RESULT_44444";

    protect.mockRejectedValueOnce(createLeakyError(`${protectSentinel}:${failingSecret}`));
    const putError = await store
      .put(session("new", { refreshToken: failingSecret }))
      .catch((error: unknown) => error);
    expectSanitizedError(putError, "Failed to protect session refresh token", [
      failingSecret,
      protectSentinel,
    ]);
    expect(db.prepare("SELECT id FROM sessions WHERE id = ?").get("new")).toBeUndefined();
    expect(db.prepare("SELECT id FROM sessions WHERE id = ?").get("expired")).toBeDefined();

    protect.mockImplementationOnce(() => {
      throw createLeakyError(`${syncProtectSentinel}:${failingSecret}`);
    });
    const casError = await store
      .putIfVersion(session("a", { refreshToken: failingSecret }), 1)
      .catch((error: unknown) => error);
    expectSanitizedError(casError, "Failed to protect session refresh token", [
      failingSecret,
      syncProtectSentinel,
    ]);
    const rowAfterFailedCas = db
      .prepare("SELECT body, version FROM sessions WHERE id = ?")
      .get("a") as { body: string; version: number };
    expect(rowAfterFailedCas.version).toBe(1);
    expect(rowAfterFailedCas.body).not.toContain(failingSecret);
    expect(await store.getVersioned(toSessionId("a"))).toEqual({
      session: session("a", { refreshToken: initialSecret }),
      version: 1,
    });

    // Unprotect failure (including on an unprotected legacy row or a sentinel-bearing adapter error)
    // must never fall back to plaintext or leak adapter details.
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at, version) VALUES (?, 1, ?, ?, 1)",
    ).run(
      "legacy-plain",
      JSON.stringify({
        characterId: 90000001,
        characterName: "Legacy Pilot",
        refreshToken: failingSecret,
        scopes: [],
        createdAt: "2026-12-07T12:00:00.000Z",
        expiresAt: "2027-01-06T12:00:00.000Z",
      }),
      new Date("2027-01-06T12:00:00Z").getTime(),
    );
    const readError = await store.get(toSessionId("legacy-plain")).catch((error: unknown) => error);
    expectSanitizedError(readError, "Failed to unprotect session refresh token", [failingSecret]);

    unprotect.mockRejectedValueOnce(createLeakyError(`${unprotectSentinel}:${initialSecret}`));
    const leakyUnprotectError = await store
      .getVersioned(toSessionId("a"))
      .catch((error: unknown) => error);
    expectSanitizedError(leakyUnprotectError, "Failed to unprotect session refresh token", [
      initialSecret,
      unprotectSentinel,
    ]);

    unprotect.mockImplementationOnce(() => {
      throw createLeakyError(`${unprotectSentinel}:${initialSecret}`);
    });
    const syncUnprotectError = await store.get(toSessionId("a")).catch((error: unknown) => error);
    expectSanitizedError(syncUnprotectError, "Failed to unprotect session refresh token", [
      initialSecret,
      unprotectSentinel,
    ]);

    unprotect.mockRejectedValueOnce(`raw-string-error:${unprotectSentinel}:${initialSecret}`);
    const nonErrorUnprotectError = await store
      .get(toSessionId("a"))
      .catch((error: unknown) => error);
    expectSanitizedError(nonErrorUnprotectError, "Failed to unprotect session refresh token", [
      initialSecret,
      unprotectSentinel,
    ]);

    // Empty or malformed non-string output from a misbehaving protector fails closed with no write.
    for (const badResult of [
      "",
      null,
      undefined,
      123,
      { raw: malformedResultSentinel },
    ] as unknown[]) {
      protect.mockResolvedValueOnce(badResult as string);
      const badProtectError = await store
        .put(session("bad-out", { refreshToken: failingSecret }))
        .catch((error: unknown) => error);
      expectSanitizedError(badProtectError, "Failed to protect session refresh token", [
        failingSecret,
        malformedResultSentinel,
      ]);
      expect(db.prepare("SELECT id FROM sessions WHERE id = ?").get("bad-out")).toBeUndefined();

      protect.mockResolvedValueOnce(badResult as string);
      const badCasProtectError = await store
        .putIfVersion(session("a", { refreshToken: failingSecret }), 1)
        .catch((error: unknown) => error);
      expectSanitizedError(badCasProtectError, "Failed to protect session refresh token", [
        failingSecret,
        malformedResultSentinel,
      ]);
      expect(
        (db.prepare("SELECT version FROM sessions WHERE id = ?").get("a") as { version: number })
          .version,
      ).toBe(1);

      unprotect.mockResolvedValueOnce(badResult as string);
      const badUnprotectError = await store
        .getVersioned(toSessionId("a"))
        .catch((error: unknown) => error);
      expectSanitizedError(badUnprotectError, "Failed to unprotect session refresh token", [
        initialSecret,
        malformedResultSentinel,
      ]);
    }
  });

  it("preserves CAS conflict detection when another write commits while protect is in flight", async () => {
    const db = new DatabaseSync(":memory:");
    const { protector, protect } = createSyntheticProtector();
    const store = new SqliteSessionRepository(db, protector, now);
    await store.put(session("a", { refreshToken: "r1" }));

    let releaseProtect!: (protectedValue: string) => void;
    protect.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          releaseProtect = resolve;
        }),
    );

    const slowCas = store.putIfVersion(session("a", { refreshToken: "r-slow" }), 1);
    const fastCas = await store.putIfVersion(session("a", { refreshToken: "r-fast" }), 1);
    expect(fastCas).toEqual({ kind: "updated", version: 2 });

    releaseProtect(`protected::${Buffer.from("r-slow", "utf8").toString("base64url")}`);
    expect(await slowCas).toEqual({ kind: "conflict" });
    expect(await store.getVersioned(toSessionId("a"))).toEqual({
      session: session("a", { refreshToken: "r-fast" }),
      version: 2,
    });
  });

  it("lists the sessions of one character", async () => {
    const store = new SqliteSessionRepository(
      new DatabaseSync(":memory:"),
      createSyntheticProtector().protector,
      now,
    );
    await store.put(session("a"));
    await store.put(session("b"));
    await store.put(session("c", { characterId: toCharacterId(90000002) }));

    expect([...(await store.idsOf(toCharacterId(90000001)))].sort()).toEqual(["a", "b"]);
    await store.delete(toSessionId("a"));
    await store.forgetIds();
    expect(await store.idsOf(toCharacterId(90000001))).toEqual(["b"]);
    expect(await store.idsOf(toCharacterId(90000003))).toEqual([]);
  });
});
