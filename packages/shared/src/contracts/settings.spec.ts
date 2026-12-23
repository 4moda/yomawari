import { describe, expect, expectTypeOf, it } from "vitest";
import {
  DEFAULT_LOCALE,
  DEFAULT_THEME,
  INTEL_CHANNEL_MAX_LENGTH,
  INTEL_CHANNELS_MAX,
  SETTINGS_PATH,
  settingsPath,
  SUPPORTED_LOCALES,
  THEMES,
  WATCH_RANGE_DEFAULT,
  WATCH_RANGE_MAX,
  WATCH_RANGE_MIN,
  type SettingsDto,
  type SettingsLocale,
  type Theme,
} from "./settings";

describe("settings shared constants", () => {
  it("exports the API path and limits", () => {
    expect(SETTINGS_PATH).toBe("/api/v1/characters/:characterId/settings");
    expect(settingsPath(42)).toBe("/api/v1/characters/42/settings");
    expect([WATCH_RANGE_MIN, WATCH_RANGE_DEFAULT, WATCH_RANGE_MAX]).toEqual([0, 2, 10]);
    expect([INTEL_CHANNELS_MAX, INTEL_CHANNEL_MAX_LENGTH]).toEqual([50, 100]);
    expect(SUPPORTED_LOCALES).toEqual(["en"]);
    expect(DEFAULT_LOCALE).toBe("en");
    expect(THEMES).toEqual(["dark", "light"]);
    expect(DEFAULT_THEME).toBe("dark");
  });
});

describe("SettingsDto", () => {
  it("holds the channels, the watch range, the locale, the report duration, the alert choices and the theme", () => {
    expectTypeOf<SettingsDto>().toEqualTypeOf<{
      readonly intelChannels: readonly string[];
      readonly watchRange: number;
      readonly locale: SettingsLocale;
      readonly reportMinutes: 5 | 10 | 15 | 30;
      readonly alertJumps: 1 | 3 | 5 | 10;
      readonly alertSound: boolean;
      readonly theme: Theme;
    }>();
  });
});
