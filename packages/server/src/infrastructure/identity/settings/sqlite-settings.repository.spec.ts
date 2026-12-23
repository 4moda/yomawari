import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { toAccountId } from "@yomawari/shared/domain/identity/account.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  createSettings,
  type Settings,
  type SettingsInput,
} from "@yomawari/shared/domain/identity/settings.entity";
import { localAccountSettingsOwner, SqliteSettingsRepository } from "./sqlite-settings.repository";

const ownerA = toOwnerId("character:90000001");
const ownerB = toOwnerId("character:90000002");

function settings(
  ownerId = ownerA,
  overrides: Partial<Omit<SettingsInput, "ownerId">> = {},
): Settings {
  return createSettings({
    ownerId,
    intelChannels: ["Delve Intel", "Querious Intel"],
    watchRange: 4,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
    theme: "dark",
    ...overrides,
  });
}

describe("SqliteSettingsRepository", () => {
  let folder: string | null = null;

  afterEach(async () => {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
    folder = null;
  });

  it("gives null for an owner it does not have", async () => {
    const store = new SqliteSettingsRepository(new DatabaseSync(":memory:"));

    expect(await store.get(ownerA)).toBeNull();
  });

  it("gives back the settings it was given, by ownerId", async () => {
    const store = new SqliteSettingsRepository(new DatabaseSync(":memory:"));
    const a = settings(ownerA);
    const b = settings(ownerB, { intelChannels: [], watchRange: 0 });
    await store.put(a);
    await store.put(b);

    expect(await store.get(ownerA)).toEqual(a);
    expect(await store.get(ownerB)).toEqual(b);
  });

  it("replaces settings under the same ownerId", async () => {
    const store = new SqliteSettingsRepository(new DatabaseSync(":memory:"));
    await store.put(settings(ownerA));
    const updated = settings(ownerA, { intelChannels: ["Fountain Intel"], watchRange: 8 });
    await store.put(updated);

    expect(await store.get(ownerA)).toEqual(updated);
  });

  it("keeps a previously initialized or unknown-format row without re-reading legacy", () => {
    const db = new DatabaseSync(":memory:");
    try {
      const store = new SqliteSettingsRepository(db);
      const account = toAccountId("existing-fixture");
      const owner = localAccountSettingsOwner(account);
      db.prepare(
        "INSERT INTO settings (id, shape, body, expires_at) VALUES (?, 0, '{}', NULL)",
      ).run(owner);
      db.prepare(
        "INSERT INTO settings (id, shape, body, expires_at) VALUES (?, 1, 'invalid', NULL)",
      ).run(ownerA);
      expect(store.initializeAccount(account, toCharacterId(90000001))).toBe(false);
      expect(store.updateAccount(account, settings(owner))).toBe(false);
      expect(db.prepare("SELECT shape, body FROM settings WHERE id = ?").get(owner)).toMatchObject({
        shape: 0,
        body: "{}",
      });
    } finally {
      db.close();
    }
  });

  it("preserves the winner of an initialization conflict", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      const store = new SqliteSettingsRepository(db);
      const account = toAccountId("conflict-fixture");
      const owner = localAccountSettingsOwner(account);
      await store.put(settings(ownerA, { watchRange: 1 }));
      // Simulate a unique-key winner after the existence check, before the attempted INSERT.
      db.exec(`CREATE TRIGGER concurrent_settings BEFORE INSERT ON settings
        WHEN NEW.id LIKE 'account:%' AND NEW.shape = 1
        BEGIN INSERT INTO settings (id, shape, body, expires_at) VALUES (NEW.id, 0, '{}', NULL); END`);
      expect(store.initializeAccount(account, toCharacterId(90000001))).toBe(false);
      expect(db.prepare("SELECT shape, body FROM settings WHERE id = ?").get(owner)).toMatchObject({
        shape: 0,
        body: "{}",
      });
      expect(await store.get(ownerA)).toEqual(settings(ownerA, { watchRange: 1 }));
    } finally {
      db.close();
    }
  });

  it("deletes settings, and deleting a missing owner is not an error", async () => {
    const store = new SqliteSettingsRepository(new DatabaseSync(":memory:"));
    await store.put(settings(ownerA));
    await store.delete(ownerA);
    await store.delete(ownerB);

    expect(await store.get(ownerA)).toBeNull();
  });

  it("keeps settings in the database file with expires_at NULL", async () => {
    folder = await mkdtemp(join(tmpdir(), "yomawari-"));
    const path = join(folder, "test.sqlite");
    const first = new DatabaseSync(path);
    await new SqliteSettingsRepository(first).put(settings(ownerA));
    const raw = first.prepare("SELECT expires_at FROM settings WHERE id = ?").get(ownerA);
    first.close();

    expect(raw).toEqual({ expires_at: null });

    const second = new DatabaseSync(path);
    const found = await new SqliteSettingsRepository(second).get(ownerA);
    second.close();

    expect(found).toEqual(settings(ownerA));
  });

  it("reads a row of another shape as unsaved", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSettingsRepository(db);
    db.prepare("INSERT INTO settings (id, shape, body, expires_at) VALUES (?, 0, '{}', NULL)").run(
      ownerA,
    );

    expect(await store.get(ownerA)).toBeNull();
  });

  it("reads a row saved before the report duration with the default, keeping the rest", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSettingsRepository(db);
    const body = JSON.stringify({ intelChannels: ["Delve Intel"], watchRange: 4, locale: "en" });
    db.prepare("INSERT INTO settings (id, shape, body, expires_at) VALUES (?, 1, ?, NULL)").run(
      ownerA,
      body,
    );

    expect(await store.get(ownerA)).toMatchObject({
      watchRange: 4,
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
      theme: "dark",
    });
  });

  it("throws for a row of the current shape that is not valid settings", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSettingsRepository(db);
    db.prepare("INSERT INTO settings (id, shape, body, expires_at) VALUES (?, 1, '{}', NULL)").run(
      ownerA,
    );

    await expect(store.get(ownerA)).rejects.toThrow();
  });
});
