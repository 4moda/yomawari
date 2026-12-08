import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { SettingsRepository } from "../application/settings-repository.port";
import { toOwnerId } from "../domain/owner-id.value";
import { createSettings, type Settings, type SettingsInput } from "../domain/settings.entity";
import { MemorySettingsRepository, SqliteSettingsRepository } from "./settings.repository";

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
    ...overrides,
  });
}

// The same rules for every store (ADR 0009).
describe.each<[string, () => SettingsRepository]>([
  ["MemorySettingsRepository", () => new MemorySettingsRepository()],
  ["SqliteSettingsRepository", () => new SqliteSettingsRepository(new DatabaseSync(":memory:"))],
])("%s", (_, open) => {
  it("gives null for an owner it does not have", async () => {
    expect(await open().get(ownerA)).toBeNull();
  });

  it("gives back the settings it was given, by ownerId", async () => {
    const store = open();
    const a = settings(ownerA);
    const b = settings(ownerB, { intelChannels: [], watchRange: 0 });
    await store.put(a);
    await store.put(b);

    expect(await store.get(ownerA)).toEqual(a);
    expect(await store.get(ownerB)).toEqual(b);
  });

  it("replaces settings under the same ownerId", async () => {
    const store = open();
    await store.put(settings(ownerA));
    const updated = settings(ownerA, { intelChannels: ["Fountain Intel"], watchRange: 8 });
    await store.put(updated);

    expect(await store.get(ownerA)).toEqual(updated);
  });

  it("deletes settings, and deleting a missing owner is not an error", async () => {
    const store = open();
    await store.put(settings(ownerA));
    await store.delete(ownerA);
    await store.delete(ownerB);

    expect(await store.get(ownerA)).toBeNull();
  });
});

describe("SqliteSettingsRepository", () => {
  let folder: string | null = null;

  afterEach(async () => {
    if (folder !== null) await rm(folder, { recursive: true, force: true });
    folder = null;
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

  it("throws for a row of the current shape that is not valid settings", async () => {
    const db = new DatabaseSync(":memory:");
    const store = new SqliteSettingsRepository(db);
    db.prepare("INSERT INTO settings (id, shape, body, expires_at) VALUES (?, 1, '{}', NULL)").run(
      ownerA,
    );

    await expect(store.get(ownerA)).rejects.toThrow();
  });
});
