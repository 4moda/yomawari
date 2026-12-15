import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import { createKillmail } from "@yomawari/domain/activity/killmail.entity";
import { fetchedKillList } from "@yomawari/domain/activity/system-kill-list.value";
import { SqliteSystemKillListRepository } from "./sqlite-system-kill-list.repository";

const TAMA = toSystemId(30002813);
const NOW = new Date("2026-12-14T12:00:00Z");
const NOBODY = {
  characterId: null,
  corporationId: null,
  allianceId: null,
  shipTypeId: null,
  shipGroupId: null,
};

const list = fetchedKillList(
  TAMA,
  [
    createKillmail({
      id: 1,
      occurredAt: new Date("2026-12-14T11:00:00Z"),
      systemId: TAMA,
      victim: { ...NOBODY, characterId: 91000001, shipTypeId: 587 },
      attackers: [{ ...NOBODY, corporationId: 98000001 }],
      totalValue: 1234.5,
    }),
  ],
  NOW,
);

describe("SqliteSystemKillListRepository", () => {
  let folder: string | null = null;

  afterEach(async () => {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
    folder = null;
  });

  it("gives null for a system it does not have, else the last list put", async () => {
    const store = new SqliteSystemKillListRepository(new DatabaseSync(":memory:"));
    expect(await store.get(TAMA)).toBeNull();

    await store.put({ ...list, kills: [] });
    await store.put(list);

    expect(await store.get(TAMA)).toEqual(list);
    expect(await store.get(toSystemId(30000142))).toBeNull();
  });

  it("keeps a list in the database file, with its expiry", async () => {
    folder = await mkdtemp(join(tmpdir(), "yomawari-"));
    const path = join(folder, "test.sqlite");
    const first = new DatabaseSync(path);
    await new SqliteSystemKillListRepository(first).put(list);
    const row = first.prepare("SELECT expires_at FROM system_kill_lists").get();
    first.close();

    const second = new DatabaseSync(path);
    const found = await new SqliteSystemKillListRepository(second).get(TAMA);
    second.close();

    expect(row).toEqual({ expires_at: Date.parse("2026-12-21T12:00:00Z") });
    expect(found).toEqual(list);
  });

  it.each([
    ["of another shape", 0, "{}"],
    ["with a damaged body", 1, "{"],
    ["with a body that is no list", 1, "{}"],
  ])("reads a row %s as none", async (_, shape, body) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSystemKillListRepository(db);
    db.prepare(
      "INSERT INTO system_kill_lists (id, shape, body, expires_at) VALUES (?, ?, ?, NULL)",
    ).run(String(TAMA), shape, body);

    expect(await store.get(TAMA)).toBeNull();
    warn.mockRestore();
  });
});
