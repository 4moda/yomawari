import type { CharacterId } from "../../shared-kernel/character-id.value";
import { ownerIdForCharacter } from "../domain/owner-id.value";
import { createSettings, defaultSettings, type Settings } from "../domain/settings.entity";
import type { SettingsRepository } from "./settings-repository.port";

/** Settings fields supplied when updating a character's settings. */
export interface SaveSettingsInput {
  readonly intelChannels: readonly string[];
  readonly watchRange: number;
  readonly locale: string;
}

/** Reading and saving a character's settings, falling back to defaults when unsaved. */
export class SettingsUseCase {
  constructor(private readonly repository: SettingsRepository) {}

  /** Saved settings for the character, or defaults when none have been saved yet. */
  async getForCharacter(characterId: CharacterId): Promise<Settings> {
    const ownerId = ownerIdForCharacter(characterId);
    return (await this.repository.get(ownerId)) ?? defaultSettings(ownerId);
  }

  /** Validates, saves, and returns the character's settings. */
  async saveForCharacter(characterId: CharacterId, input: SaveSettingsInput): Promise<Settings> {
    const settings = createSettings({ ...input, ownerId: ownerIdForCharacter(characterId) });
    await this.repository.put(settings);
    return settings;
  }
}
