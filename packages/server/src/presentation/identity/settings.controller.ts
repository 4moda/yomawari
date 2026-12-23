import { apiError, isApiErrorResponse, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { SettingsDto } from "@yomawari/shared/settings";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  SESSION_USECASE_TOKEN,
  type SessionUseCase,
} from "../../application/identity/session.usecase";
import {
  SETTINGS_USECASE_TOKEN,
  type SaveSettingsInput,
  type SettingsUseCase,
} from "../../application/identity/settings.usecase";
import {
  InvalidSettingsError,
  type Settings,
} from "@yomawari/shared/domain/identity/settings.entity";

/** The session cookie value a request carried; the routes extract it. */
export interface SettingsCookieValues {
  readonly session: string | undefined;
}

/** Result of a settings call. `clearSession` is true when a stale session cookie should be removed. */
export interface SettingsReply {
  readonly body: SettingsDto | ApiErrorResponse;
  readonly clearSession: boolean;
}

/**
 * Reading and updating the logged-in user's settings. Knows nothing about HTTP: the routes map
 * the error code to a status and clear expired session cookies.
 */
@injectable()
export class SettingsController {
  constructor(
    @inject(SESSION_USECASE_TOKEN) private readonly sessions: SessionUseCase,
    @inject(SETTINGS_USECASE_TOKEN) private readonly settings: SettingsUseCase,
  ) {}

  async get(cookies: SettingsCookieValues): Promise<SettingsReply> {
    const session = await this.sessions.current(cookies.session ?? null);
    if (session === null) {
      return {
        body: apiError("unauthorized", "Login required"),
        clearSession: cookies.session !== undefined,
      };
    }
    const saved = await this.settings.getForCharacter(session.characterId);
    return { body: settingsDto(saved), clearSession: false };
  }

  async update(cookies: SettingsCookieValues, body: unknown): Promise<SettingsReply> {
    const session = await this.sessions.current(cookies.session ?? null);
    if (session === null) {
      return {
        body: apiError("unauthorized", "Login required"),
        clearSession: cookies.session !== undefined,
      };
    }
    const parsed = parseSettingsUpdateBody(body);
    if (isApiErrorResponse(parsed)) {
      return { body: parsed, clearSession: false };
    }
    try {
      const saved = await this.settings.saveForCharacter(session.characterId, parsed);
      return { body: settingsDto(saved), clearSession: false };
    } catch (error) {
      if (error instanceof InvalidSettingsError) {
        return { body: apiError("badRequest", error.message), clearSession: false };
      }
      throw error;
    }
  }
}

export function parseSettingsUpdateBody(body: unknown): SaveSettingsInput | ApiErrorResponse {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return apiError("badRequest", "Request body must be a JSON object");
  }
  const record = body as Record<string, unknown>;
  const { intelChannels, watchRange, locale, reportMinutes, alertJumps, alertSound, theme } =
    record;
  if (
    !Array.isArray(intelChannels) ||
    !intelChannels.every((channel): channel is string => typeof channel === "string")
  ) {
    return apiError("badRequest", "intelChannels must be an array of strings");
  }
  if (typeof watchRange !== "number") {
    return apiError("badRequest", "watchRange must be a number");
  }
  if (typeof locale !== "string") {
    return apiError("badRequest", "locale must be a string");
  }
  if (typeof reportMinutes !== "number") {
    return apiError("badRequest", "reportMinutes must be a number");
  }
  if (typeof alertJumps !== "number") {
    return apiError("badRequest", "alertJumps must be a number");
  }
  if (typeof alertSound !== "boolean") {
    return apiError("badRequest", "alertSound must be a boolean");
  }
  if (theme !== undefined && typeof theme !== "string") {
    return apiError("badRequest", "theme must be a string");
  }
  return { intelChannels, watchRange, locale, reportMinutes, alertJumps, alertSound, theme };
}

export function settingsDto(settings: Settings): SettingsDto {
  return {
    intelChannels: [...settings.intelChannels],
    watchRange: settings.watchRange,
    locale: settings.locale,
    reportMinutes: settings.reportMinutes,
    alertJumps: settings.alertJumps,
    alertSound: settings.alertSound,
    theme: settings.theme,
  };
}

export const SETTINGS_CONTROLLER_TOKEN = createToken<SettingsController>(
  "identity.SettingsController",
);
