import type { SettingsDto } from "@yomawari/shared/settings";
import type { ApiResult } from "./map-api.port";

/** The user settings API as the settings page needs it. Implemented in infrastructure. */
export interface SettingsApi {
  /** Reads the logged-in user's saved settings (or defaults). */
  get(): Promise<ApiResult<SettingsDto>>;
  /** Replaces the logged-in user's settings and returns what the server saved. */
  update(settings: SettingsDto): Promise<ApiResult<SettingsDto>>;
}
