import { describe, expect, it } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  createSession,
  toSessionId,
  type Session,
} from "@yomawari/shared/domain/identity/session.entity";
import { MemorySessionRepository } from "./memory-session.repository";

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

describe("MemorySessionRepository", () => {
  it("gives null for a key it does not have", async () => {
    expect(await new MemorySessionRepository().get(toSessionId("missing"))).toBeNull();
  });

  it("gives back the session it was given, by its key", async () => {
    const store = new MemorySessionRepository();
    await store.put(session("a"));
    await store.put(session("b", { characterName: "Other Pilot", scopes: [], refreshToken: null }));

    expect(await store.get(toSessionId("a"))).toEqual(session("a"));
    expect(await store.get(toSessionId("b"))).toEqual(
      session("b", { characterName: "Other Pilot", scopes: [], refreshToken: null }),
    );
  });

  it("replaces the session under the same key", async () => {
    const store = new MemorySessionRepository();
    await store.put(session("a"));
    await store.put(session("a", { refreshToken: "rotated" }));

    expect(await store.get(toSessionId("a"))).toEqual(session("a", { refreshToken: "rotated" }));
  });

  it("deletes a session, and deleting a missing one is not an error", async () => {
    const store = new MemorySessionRepository();
    await store.put(session("a"));
    await store.delete(toSessionId("a"));
    await store.delete(toSessionId("missing"));

    expect(await store.get(toSessionId("a"))).toBeNull();
  });

  it("tracks versions on put and enforces compare-and-swap on putIfVersion", async () => {
    const store = new MemorySessionRepository();
    const id = toSessionId("a");
    expect(await store.getVersioned(id)).toBeNull();
    expect(await store.putIfVersion(session("a"), 1)).toEqual({ kind: "conflict" });

    await store.put(session("a"));
    expect(await store.getVersioned(id)).toEqual({ session: session("a"), version: 1 });

    expect(await store.putIfVersion(session("a", { refreshToken: "rotated" }), 1)).toEqual({
      kind: "updated",
      version: 2,
    });
    expect(await store.putIfVersion(session("a", { refreshToken: "stale" }), 1)).toEqual({
      kind: "conflict",
    });
    expect(await store.getVersioned(id)).toEqual({
      session: session("a", { refreshToken: "rotated" }),
      version: 2,
    });
  });

  it("lists the sessions of one character", async () => {
    const store = new MemorySessionRepository();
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
