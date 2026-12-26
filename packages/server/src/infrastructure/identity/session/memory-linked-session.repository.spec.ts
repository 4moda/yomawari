import { toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { describe, expect, it } from "vitest";
import { MemoryLinkedSessionRepository } from "./memory-linked-session.repository";

const main = toSessionId("main");
const link = {
  sessionId: toSessionId("second"),
  characterId: toCharacterId(90000002),
  characterName: "Second Pilot",
};

describe("MemoryLinkedSessionRepository", () => {
  it("replaces and deletes only the list of one session", async () => {
    const store = new MemoryLinkedSessionRepository();
    expect(await store.get(main)).toEqual([]);
    await store.put(main, [link]);
    await store.put(toSessionId("other"), [link]);
    expect(await store.get(main)).toEqual([link]);
    await store.delete(main);
    expect(await store.get(main)).toEqual([]);
    expect(await store.get(toSessionId("other"))).toEqual([link]);
  });
});
