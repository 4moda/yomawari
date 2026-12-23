import type { OwnerId } from "../shared-kernel/owner-id.value";

/** Minimum jumps from a route to watch. */
export const WATCH_RANGE_MIN = 0;
/** Maximum jumps from a route to watch. */
export const WATCH_RANGE_MAX = 10;
/** Default jumps from a route to watch for an unsaved owner. */
export const WATCH_RANGE_DEFAULT = 2;

/** How long an enemy report stays shown, in minutes: the choices. */
export const REPORT_MINUTES_CHOICES = [5, 10, 15, 30] as const;
/** Default report duration for an unsaved owner. */
export const REPORT_MINUTES_DEFAULT = 10;

export type ReportMinutes = (typeof REPORT_MINUTES_CHOICES)[number];

/** How far a new enemy report may be to raise an alert, in jumps: the choices. */
export const ALERT_JUMPS_CHOICES = [1, 3, 5, 10] as const;
export const ALERT_JUMPS_DEFAULT = 5;

export type AlertJumps = (typeof ALERT_JUMPS_CHOICES)[number];

/** Maximum number of intel channels allowed in settings. */
export const INTEL_CHANNELS_MAX = 50;
/** Maximum length of one intel channel name after trimming. */
export const INTEL_CHANNEL_MAX_LENGTH = 100;

/** Supported UI locales. Only English for now. */
export const SUPPORTED_LOCALES = ["en"] as const;
export const DEFAULT_LOCALE = "en";

export type SettingsLocale = (typeof SUPPORTED_LOCALES)[number];

/** The colors of the screen: the choices. */
export const THEMES = ["dark", "light"] as const;
export const DEFAULT_THEME = "dark";

export type Theme = (typeof THEMES)[number];

const CONTROL_CHAR = /\p{Cc}/u;

/** User settings for one owner (the aggregate Settings in docs/domain/contexts.md). */
export interface Settings {
  readonly ownerId: OwnerId;
  /** Intel channel names, trimmed and unique (case-insensitive). */
  readonly intelChannels: readonly string[];
  /** Whole number of jumps from a route to watch (WATCH_RANGE_MIN..WATCH_RANGE_MAX). */
  readonly watchRange: number;
  readonly locale: SettingsLocale;
  readonly reportMinutes: ReportMinutes;
  /** Jumps within which a new enemy report raises an alert. */
  readonly alertJumps: AlertJumps;
  /** Whether an alert is heard; it is shown either way. */
  readonly alertSound: boolean;
  readonly theme: Theme;
}

/** Unvalidated values used to construct Settings. */
export interface SettingsInput {
  readonly ownerId: OwnerId;
  readonly intelChannels: readonly string[];
  readonly watchRange: number;
  readonly locale: string;
  readonly reportMinutes: number;
  readonly alertJumps: number;
  readonly alertSound: boolean;
  readonly theme: string;
}

export class InvalidSettingsError extends Error {
  override readonly name = "InvalidSettingsError";
}

function isSettingsLocale(value: string): value is SettingsLocale {
  return SUPPORTED_LOCALES.some((locale) => locale === value);
}

function isReportMinutes(value: number): value is ReportMinutes {
  return REPORT_MINUTES_CHOICES.some((minutes) => minutes === value);
}

function isAlertJumps(value: number): value is AlertJumps {
  return ALERT_JUMPS_CHOICES.some((jumps) => jumps === value);
}

function isTheme(value: string): value is Theme {
  return THEMES.some((theme) => theme === value);
}

/** Default settings returned when an owner has not saved any yet. */
export function defaultSettings(ownerId: OwnerId): Settings {
  return createSettings({
    ownerId,
    intelChannels: [],
    watchRange: WATCH_RANGE_DEFAULT,
    locale: DEFAULT_LOCALE,
    reportMinutes: REPORT_MINUTES_DEFAULT,
    alertJumps: ALERT_JUMPS_DEFAULT,
    alertSound: true,
    theme: DEFAULT_THEME,
  });
}

/** Checks every rule, trims channel names, and returns a frozen copy with only Settings fields. */
export function createSettings(input: SettingsInput): Settings {
  const { ownerId, intelChannels, watchRange, locale, reportMinutes } = input;
  const { alertJumps, alertSound, theme } = input;
  if (intelChannels.length > INTEL_CHANNELS_MAX) {
    throw new InvalidSettingsError(
      `intelChannels must contain at most ${String(INTEL_CHANNELS_MAX)} channels`,
    );
  }
  const channels: string[] = [];
  const seen = new Set<string>();
  for (const raw of intelChannels) {
    if (CONTROL_CHAR.test(raw)) {
      throw new InvalidSettingsError("Intel channel names must not contain control characters");
    }
    const trimmed = raw.trim();
    if (trimmed === "") {
      throw new InvalidSettingsError("Intel channel names must not be empty");
    }
    if (trimmed.length > INTEL_CHANNEL_MAX_LENGTH) {
      throw new InvalidSettingsError(
        `Intel channel names must be at most ${String(INTEL_CHANNEL_MAX_LENGTH)} characters`,
      );
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      throw new InvalidSettingsError(`Duplicate intel channel: ${trimmed}`);
    }
    seen.add(key);
    channels.push(trimmed);
  }
  if (
    !Number.isInteger(watchRange) ||
    watchRange < WATCH_RANGE_MIN ||
    watchRange > WATCH_RANGE_MAX
  ) {
    throw new InvalidSettingsError(
      `watchRange must be a whole number from ${String(WATCH_RANGE_MIN)} to ${String(WATCH_RANGE_MAX)}`,
    );
  }
  if (!isSettingsLocale(locale)) {
    throw new InvalidSettingsError(`locale must be one of: ${SUPPORTED_LOCALES.join(", ")}`);
  }
  if (!isReportMinutes(reportMinutes)) {
    throw new InvalidSettingsError(
      `reportMinutes must be one of: ${REPORT_MINUTES_CHOICES.join(", ")}`,
    );
  }
  if (!isAlertJumps(alertJumps)) {
    throw new InvalidSettingsError(`alertJumps must be one of: ${ALERT_JUMPS_CHOICES.join(", ")}`);
  }
  if (!isTheme(theme)) {
    throw new InvalidSettingsError(`theme must be one of: ${THEMES.join(", ")}`);
  }
  return Object.freeze({
    ownerId,
    intelChannels: Object.freeze(channels),
    watchRange,
    locale,
    reportMinutes,
    alertJumps,
    alertSound,
    theme,
  });
}
