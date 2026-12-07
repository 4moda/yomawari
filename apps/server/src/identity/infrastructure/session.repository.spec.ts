import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import type { SessionRepository } from "../application/session-repository.port";
import { createSession, toSessionId, type Session } from "../domain/session.entity";
import { MemorySessionRepository, SqliteSessionRepository } from "./session.repository";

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

// The same rules for every store (ADR 0009).
describe.each<[string, () => SessionRepository]>([
  ["MemorySessionRepository", () => new MemorySessionRepository()],
  ["SqliteSessionRepository", () => new SqliteSessionRepository(new DatabaseSync(":memory:"), now)],
])("%s", (_, open) => {
  it("gives null for a key it does not have", async () => {
    expect(await open().get(toSessionId("missing"))).toBeNull();
  });

  it("gives back the session it was given, by its key", async () => {
    const store = open();
    await store.put(session("a"));
    await store.put(session("b", { characterName: "Other Pilot", scopes: [], refreshToken: null }));

    expect(await store.get(toSessionId("a"))).toEqual(session("a"));
    expect(await store.get(toSessionId("b"))).toEqual(
      session("b", { characterName: "Other Pilot", scopes: [], refreshToken: null }),
    );
  });

  it("replaces the session under the same key", async () => {
    const store = open();
    await store.put(session("a"));
    await store.put(session("a", { refreshToken: "rotated" }));

    expect(await store.get(toSessionId("a"))).toEqual(session("a", { refreshToken: "rotated" }));
  });

  it("deletes a session, and deleting a missing one is not an error", async () => {
    const store = open();
    await store.put(session("a"));
    await store.delete(toSessionId("a"));
    await store.delete(toSessionId("missing"));

    expect(await store.get(toSessionId("a"))).toBeNull();
  });
});

describe("SqliteSessionRepository", () => {
  let folder: string | null = null;

  afterEach(async () => {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
    folder = null;
  });

  it("keeps the sessions in the database file", async () => {
    folder = await mkdtemp(join(tmpdir(), "yomawari-"));
    const path = join(folder, "test.sqlite");
    const first = new DatabaseSync(path);
    await new SqliteSessionRepository(first, now).put(session("a"));
    first.close();

    const second = new DatabaseSync(path);
    const found = await new SqliteSessionRepository(second, now).get(toSessionId("a"));
    second.close();

    expect(found).toEqual(session("a"));
  });

  it("drops expired sessions when it saves one", async () => {
    const store = new SqliteSessionRepository(new DatabaseSync(":memory:"), now);
    await store.put(session("old", { expiresAt: new Date("2026-12-07T13:00:00Z") }));
    await store.put(session("new"));

    expect(await store.get(toSessionId("old"))).toBeNull();
    expect(await store.get(toSessionId("new"))).toEqual(session("new"));
  });

  it("reads a row of another shape as no session", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSessionRepository(db, now);
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at) VALUES ('a', 0, '{}', NULL)",
    ).run();

    expect(await store.get(toSessionId("a"))).toBeNull();
  });

  it("throws for a row of the current shape that is not a valid session", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSessionRepository(db, now);
    db.prepare(
      "INSERT INTO sessions (id, shape, body, expires_at) VALUES ('a', 1, '{}', NULL)",
    ).run();

    await expect(store.get(toSessionId("a"))).rejects.toThrow();
  });
});
