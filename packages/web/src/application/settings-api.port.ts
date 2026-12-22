import type { SettingsDto } from "@yomawari/shared/settings";
import type { ApiResult } from "./api-result.port";

/** The user settings API as the settings page needs it. Implemented in infrastructure. */
export interface SettingsApi {
  /** Reads the logged-in character's saved settings (or defaults). */
  get(characterId: number): Promise<ApiResult<SettingsDto>>;
  /** Replaces the logged-in character's settings and returns what the server saved. */
  update(characterId: number, settings: SettingsDto): Promise<ApiResult<SettingsDto>>;
}
