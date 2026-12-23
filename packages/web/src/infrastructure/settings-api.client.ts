import { isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  ALERT_JUMPS_CHOICES,
  DEFAULT_THEME,
  INTEL_CHANNEL_MAX_LENGTH,
  INTEL_CHANNELS_MAX,
  REPORT_MINUTES_CHOICES,
  settingsPath,
  SUPPORTED_LOCALES,
  THEMES,
  WATCH_RANGE_MAX,
  WATCH_RANGE_MIN,
  type SettingsDto,
} from "@yomawari/shared/settings";
import { z } from "zod";
import type { ApiResult } from "../application/api-result.port";
import type { SettingsApi } from "../application/settings-api.port";

// The type annotation fails the build if the schema and the shared SettingsDto drift apart.
const settingsSchema: z.ZodType<SettingsDto> = z.object({
  intelChannels: z.array(z.string().max(INTEL_CHANNEL_MAX_LENGTH)).max(INTEL_CHANNELS_MAX),
  watchRange: z.number().int().min(WATCH_RANGE_MIN).max(WATCH_RANGE_MAX),
  locale: z.enum(SUPPORTED_LOCALES),
  reportMinutes: z.literal(REPORT_MINUTES_CHOICES),
  alertJumps: z.literal(ALERT_JUMPS_CHOICES),
  alertSound: z.boolean(),
  // A server from before this field sends none.
  theme: z.enum(THEMES).default(DEFAULT_THEME),
});

/** The settings API over HTTP, on the same origin (the session cookie goes with it). */
export class SettingsApiClient implements SettingsApi {
  constructor(private readonly fetchFn: typeof fetch = (...args) => fetch(...args)) {}

  get(characterId: number): Promise<ApiResult<SettingsDto>> {
    return this.request(settingsPath(characterId));
  }

  update(characterId: number, settings: SettingsDto): Promise<ApiResult<SettingsDto>> {
    // The browser adds the Origin header, which the server checks on every PUT.
    return this.request(settingsPath(characterId), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
  }

  private async request(url: string, init?: RequestInit): Promise<ApiResult<SettingsDto>> {
    try {
      const response = await (init === undefined ? this.fetchFn(url) : this.fetchFn(url, init));
      const body: unknown = await response.json();
      if (isApiErrorResponse(body)) return { kind: "error", code: body.error.code };
      const parsed = settingsSchema.safeParse(body);
      if (!response.ok || !parsed.success) return { kind: "error", code: "internal" };
      return { kind: "ok", value: parsed.data };
    } catch {
      // The server is down, or the body is not JSON.
      return { kind: "error", code: "internal" };
    }
  }
}
