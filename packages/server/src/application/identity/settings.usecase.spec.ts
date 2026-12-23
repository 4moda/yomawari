import { describe, expect, it } from "vitest";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  ownerIdForCharacter,
  type OwnerId,
} from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  defaultSettings,
  InvalidSettingsError,
  type Settings,
} from "@yomawari/shared/domain/identity/settings.entity";
import type { SettingsRepository } from "./settings-repository.port";
import { SettingsUseCase } from "./settings.usecase";

function fakeRepository(): SettingsRepository & { saved: Map<OwnerId, Settings> } {
  const saved = new Map<OwnerId, Settings>();
  return {
    saved,
    get: (ownerId) => Promise.resolve(saved.get(ownerId) ?? null),
    put: (settings) => Promise.resolve(void saved.set(settings.ownerId, settings)),
    delete: (ownerId) => Promise.resolve(void saved.delete(ownerId)),
  };
}

const pilotA = toCharacterId(90000001);
const pilotB = toCharacterId(90000002);

describe("SettingsUseCase", () => {
  it("returns default settings without writing when nothing is saved", async () => {
    const repo = fakeRepository();
    const use = new SettingsUseCase(repo);

    expect(await use.getForCharacter(pilotA)).toEqual(defaultSettings(ownerIdForCharacter(pilotA)));
    expect(repo.saved.size).toBe(0);
  });

  it("saves validated settings per character and reads them back", async () => {
    const repo = fakeRepository();
    const use = new SettingsUseCase(repo);

    const saved = await use.saveForCharacter(pilotA, {
      intelChannels: ["  Delve Intel  ", "Querious Intel"],
      watchRange: 5,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
      theme: "dark",
    });

    expect(saved).toEqual({
      ownerId: ownerIdForCharacter(pilotA),
      intelChannels: ["Delve Intel", "Querious Intel"],
      watchRange: 5,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
      theme: "dark",
    });
    expect(await use.getForCharacter(pilotA)).toEqual(saved);
    expect(await use.getForCharacter(pilotB)).toEqual(defaultSettings(ownerIdForCharacter(pilotB)));
  });

  it("keeps the saved theme when the input has none", async () => {
    const use = new SettingsUseCase(fakeRepository());
    const { theme, ...input } = { ...defaultSettings(ownerIdForCharacter(pilotA)), theme: "light" };
    await use.saveForCharacter(pilotA, { ...input, theme });

    expect(await use.saveForCharacter(pilotA, { ...input, watchRange: 7 })).toMatchObject({
      watchRange: 7,
      theme: "light",
    });
  });

  it("rejects invalid settings without writing to the repository", async () => {
    const repo = fakeRepository();
    const use = new SettingsUseCase(repo);

    await expect(
      use.saveForCharacter(pilotA, {
        intelChannels: ["Delve", "delve"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      }),
    ).rejects.toThrow(InvalidSettingsError);
    expect(repo.saved.size).toBe(0);
  });
});
