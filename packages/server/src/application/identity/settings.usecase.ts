import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  createSettings,
  defaultSettings,
  type Settings,
} from "@yomawari/shared/domain/identity/settings.entity";
import { SETTINGS_REPOSITORY_TOKEN, type SettingsRepository } from "./settings-repository.port";

/** Settings fields supplied when updating a character's settings. */
export interface SaveSettingsInput {
  readonly intelChannels: readonly string[];
  readonly watchRange: number;
  readonly locale: string;
  readonly reportMinutes: number;
  readonly alertJumps: number;
  readonly alertSound: boolean;
  /** Missing from a page opened before this field was added: the saved one stays. */
  readonly theme?: string | undefined;
}

/** Reading and saving a character's settings, falling back to defaults when unsaved. */
@injectable()
export class SettingsUseCase {
  constructor(@inject(SETTINGS_REPOSITORY_TOKEN) private readonly repository: SettingsRepository) {}

  /** Saved settings for the character, or defaults when none have been saved yet. */
  async getForCharacter(characterId: CharacterId): Promise<Settings> {
    const ownerId = ownerIdForCharacter(characterId);
    return (await this.repository.get(ownerId)) ?? defaultSettings(ownerId);
  }

  /** Validates, saves, and returns the character's settings. */
  async saveForCharacter(characterId: CharacterId, input: SaveSettingsInput): Promise<Settings> {
    const settings = createSettings({
      ...input,
      ownerId: ownerIdForCharacter(characterId),
      theme: input.theme ?? (await this.getForCharacter(characterId)).theme,
    });
    await this.repository.put(settings);
    return settings;
  }
}

export const SETTINGS_USECASE_TOKEN = createToken<SettingsUseCase>("identity.SettingsUseCase");
