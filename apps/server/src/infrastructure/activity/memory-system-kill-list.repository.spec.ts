import { describe, expect, it } from "vitest";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { fetchedKillList } from "@yomawari/domain/activity/system-kill-list.value";
import { MemorySystemKillListRepository } from "./memory-system-kill-list.repository";

const TAMA = toSystemId(30002813);

describe("MemorySystemKillListRepository", () => {
  it("gives null for a system it does not have, else the last list put", async () => {
    const store = new MemorySystemKillListRepository();
    expect(await store.get(TAMA)).toBeNull();

    await store.put(fetchedKillList(TAMA, [], new Date("2026-12-14T11:00:00Z")));
    const newer = fetchedKillList(TAMA, [], new Date("2026-12-14T12:00:00Z"));
    await store.put(newer);

    expect(await store.get(TAMA)).toEqual(newer);
    expect(await store.get(toSystemId(30000142))).toBeNull();
  });
});
