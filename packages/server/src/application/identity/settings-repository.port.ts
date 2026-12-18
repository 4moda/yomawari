import { createToken } from "../../di/token";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { Settings } from "@yomawari/shared/domain/identity/settings.entity";

/**
 * Where user settings are kept: by OwnerId only, so a cloud store can replace SQLite (ADR 0009).
 * Asynchronous even where the local store is not, for the same reason.
 */
export interface SettingsRepository {
  /** The settings saved under the owner id, or null when not saved yet. */
  get(ownerId: OwnerId): Promise<Settings | null>;
  /** Saves settings under their ownerId, replacing any already there. */
  put(settings: Settings): Promise<void>;
  /** Removes settings for the owner. Removing a missing one is not an error. */
  delete(ownerId: OwnerId): Promise<void>;
}

export const SETTINGS_REPOSITORY_TOKEN = createToken<SettingsRepository>(
  "identity.SettingsRepository",
);
