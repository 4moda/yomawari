import { describe, expect, it } from "vitest";
import { toOwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  createSettings,
  type Settings,
  type SettingsInput,
} from "@yomawari/shared/domain/identity/settings.entity";
import { MemorySettingsRepository } from "./memory-settings.repository";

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

describe("MemorySettingsRepository", () => {
  it("gives null for an owner it does not have", async () => {
    expect(await new MemorySettingsRepository().get(ownerA)).toBeNull();
  });

  it("gives back the settings it was given, by ownerId", async () => {
    const store = new MemorySettingsRepository();
    const a = settings(ownerA);
    const b = settings(ownerB, { intelChannels: [], watchRange: 0 });
    await store.put(a);
    await store.put(b);

    expect(await store.get(ownerA)).toEqual(a);
    expect(await store.get(ownerB)).toEqual(b);
  });

  it("replaces settings under the same ownerId", async () => {
    const store = new MemorySettingsRepository();
    await store.put(settings(ownerA));
    const updated = settings(ownerA, { intelChannels: ["Fountain Intel"], watchRange: 8 });
    await store.put(updated);

    expect(await store.get(ownerA)).toEqual(updated);
  });

  it("deletes settings, and deleting a missing owner is not an error", async () => {
    const store = new MemorySettingsRepository();
    await store.put(settings(ownerA));
    await store.delete(ownerA);
    await store.delete(ownerB);

    expect(await store.get(ownerA)).toBeNull();
  });
});
