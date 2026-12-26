import { DatabaseSync } from "node:sqlite";
import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { describe, expect, it } from "vitest";
import { SqliteLinkedSessionRepository } from "./sqlite-linked-session.repository";

const main = toSessionId("main");
const other = toSessionId("other");
const link = {
  sessionId: toSessionId("second"),
  characterId: toCharacterId(90000002),
  characterName: "Second Pilot",
};
const ends = new Date("2026-02-01T00:00:00Z");
const during = () => new Date("2026-01-15T00:00:00Z");

describe("SqliteLinkedSessionRepository", () => {
  it("round trips, replaces and deletes only the list of one session", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteLinkedSessionRepository(db, during);
    expect(await store.get(main)).toEqual([]);
    await store.put(main, [link, { ...link, characterId: toCharacterId(90000003) }], ends);
    await store.put(other, [link], ends);
    await store.put(main, [link], ends);
    // A second repository on the same file keeps the table.
    expect(await new SqliteLinkedSessionRepository(db).get(main)).toEqual([link]);
    await store.delete(main);
    expect(await store.get(main)).toEqual([]);
    expect(await store.get(other)).toEqual([link]);
  });

  it("drops the lists of expired sessions when it stores another", async () => {
    const db = new DatabaseSync(":memory:");
    await new SqliteLinkedSessionRepository(db, during).put(main, [link], ends);
    const later = new SqliteLinkedSessionRepository(db, () => ends);
    await later.put(other, [link], new Date("2026-03-01T00:00:00Z"));
    expect(await later.get(main)).toEqual([]);
  });

  it("reads another shape as none, and rejects a broken row", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteLinkedSessionRepository(db, during);
    await store.put(main, [link], ends);
    db.exec("UPDATE linked_sessions SET shape = 2");
    expect(await store.get(main)).toEqual([]);
    db.exec("UPDATE linked_sessions SET shape = 1, body = '{}'");
    await expect(store.get(main)).rejects.toThrow();
  });
});
