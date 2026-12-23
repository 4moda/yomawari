/**
 * Path of the logged-in user's settings.
 * GET returns the saved settings (or defaults); PUT replaces them. Requires an active session.
 * Errors: ApiErrorResponse (api-error.ts).
 */
export const SETTINGS_PATH = "/api/v1/characters/:characterId/settings";

export function settingsPath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/settings`;
}

/** Minimum jumps from a route to watch. */
export const WATCH_RANGE_MIN = 0;
/** Maximum jumps from a route to watch. */
export const WATCH_RANGE_MAX = 10;
/** Default jumps from a route to watch when the user has not saved settings yet. */
export const WATCH_RANGE_DEFAULT = 2;

/** How long an enemy report stays shown, in minutes: the choices. */
export const REPORT_MINUTES_CHOICES = [5, 10, 15, 30] as const;
/** For a viewer who is logged out or has not chosen. */
export const REPORT_MINUTES_DEFAULT = 10;

export type ReportMinutes = (typeof REPORT_MINUTES_CHOICES)[number];

/** How far a new enemy report may be to raise an alert, in jumps: the choices. */
export const ALERT_JUMPS_CHOICES = [1, 3, 5, 10] as const;
export const ALERT_JUMPS_DEFAULT = 5;

export type AlertJumps = (typeof ALERT_JUMPS_CHOICES)[number];

/** Maximum number of intel channels a user may configure. */
export const INTEL_CHANNELS_MAX = 50;
/** Maximum length of one intel channel name (after trimming). */
export const INTEL_CHANNEL_MAX_LENGTH = 100;

/** Supported UI locales. Only English for now. */
export const SUPPORTED_LOCALES = ["en"] as const;
export const DEFAULT_LOCALE = "en";

export type SettingsLocale = (typeof SUPPORTED_LOCALES)[number];

/** The colors of the screen: the choices. */
export const THEMES = ["dark", "light"] as const;
export const DEFAULT_THEME = "dark";

export type Theme = (typeof THEMES)[number];

/** Body of `GET /api/settings` and `PUT /api/settings`. Time display is fixed to EVE Time (UTC). */
export interface SettingsDto {
  readonly intelChannels: readonly string[];
  readonly watchRange: number;
  readonly locale: SettingsLocale;
  readonly reportMinutes: ReportMinutes;
  readonly alertJumps: AlertJumps;
  /** Whether an alert is heard; it is shown either way. */
  readonly alertSound: boolean;
  readonly theme: Theme;
}
