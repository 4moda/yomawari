import { describe, expect, it } from "vitest";
import { toOwnerId } from "../shared-kernel/owner-id.value";
import {
  createSettings,
  DEFAULT_LOCALE,
  defaultSettings,
  INTEL_CHANNEL_MAX_LENGTH,
  INTEL_CHANNELS_MAX,
  InvalidSettingsError,
  WATCH_RANGE_DEFAULT,
  WATCH_RANGE_MAX,
  WATCH_RANGE_MIN,
  type SettingsInput,
} from "./settings.entity";

const ownerId = toOwnerId("character:90000001");

function input(overrides: Partial<SettingsInput> = {}): SettingsInput {
  return {
    ownerId,
    intelChannels: ["Delve Intel", "Querious Intel"],
    watchRange: 3,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
    theme: "dark",
    ...overrides,
  };
}

describe("defaultSettings", () => {
  it("returns empty channels, default watchRange and default locale", () => {
    expect(defaultSettings(ownerId)).toEqual({
      ownerId,
      intelChannels: [],
      watchRange: WATCH_RANGE_DEFAULT,
      locale: DEFAULT_LOCALE,
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
      theme: "dark",
    });
  });
});

describe("createSettings", () => {
  it("trims channel names, returns a frozen copy, and drops extra fields", () => {
    const channels = ["  Delve Intel  ", "Querious Intel"];
    const extra = { ...input({ intelChannels: channels }), timezone: "UTC" };
    const settings = createSettings(extra);
    channels.push("Fountain Intel");

    expect(settings).toEqual({
      ownerId,
      intelChannels: ["Delve Intel", "Querious Intel"],
      watchRange: 3,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
      theme: "dark",
    });
    expect(settings).not.toHaveProperty("timezone");
    expect(Object.isFrozen(settings)).toBe(true);
    expect(Object.isFrozen(settings.intelChannels)).toBe(true);
  });

  it("accepts boundary values for watchRange, channel count and channel length", () => {
    const maxName = "a".repeat(INTEL_CHANNEL_MAX_LENGTH);
    const maxList = Array.from({ length: INTEL_CHANNELS_MAX }, (_, i) => `ch-${String(i)}`);

    expect(createSettings(input({ watchRange: WATCH_RANGE_MIN })).watchRange).toBe(WATCH_RANGE_MIN);
    expect(createSettings(input({ watchRange: WATCH_RANGE_MAX })).watchRange).toBe(WATCH_RANGE_MAX);
    expect(createSettings(input({ intelChannels: [maxName] })).intelChannels).toEqual([maxName]);
    expect(createSettings(input({ intelChannels: maxList })).intelChannels).toHaveLength(
      INTEL_CHANNELS_MAX,
    );
  });

  it.each<[string, Partial<SettingsInput>]>([
    ["an empty channel name", { intelChannels: [""] }],
    ["a whitespace-only channel name", { intelChannels: ["   "] }],
    ["a channel name with a newline", { intelChannels: ["Delve\nIntel"] }],
    ["a channel name with a tab", { intelChannels: ["\tDelve"] }],
    ["a channel name with a NUL char", { intelChannels: ["Delve\u0000"] }],
    [
      "a channel name over the max length",
      { intelChannels: ["a".repeat(INTEL_CHANNEL_MAX_LENGTH + 1)] },
    ],
    [
      "more than the max number of channels",
      {
        intelChannels: Array.from({ length: INTEL_CHANNELS_MAX + 1 }, (_, i) => `ch-${String(i)}`),
      },
    ],
    ["duplicate channel names", { intelChannels: ["Delve", "Delve"] }],
    ["duplicate channel names ignoring case and spaces", { intelChannels: ["Delve", " delve "] }],
    ["watchRange below min", { watchRange: WATCH_RANGE_MIN - 1 }],
    ["watchRange above max", { watchRange: WATCH_RANGE_MAX + 1 }],
    ["non-integer watchRange", { watchRange: 2.5 }],
    ["NaN watchRange", { watchRange: Number.NaN }],
    [
      "a reportMinutes that is not a choice",
      { reportMinutes: 20, alertJumps: 5, alertSound: true },
    ],
    ["an alertJumps that is not a choice", { reportMinutes: 10, alertJumps: 4, alertSound: true }],
    ["unsupported locale", { locale: "ja", reportMinutes: 10, alertJumps: 5, alertSound: true }],
    ["empty locale", { locale: "" }],
    ["an unknown theme", { theme: "blue" }],
  ])("rejects %s", (_, overrides) => {
    expect(() => createSettings(input(overrides))).toThrow(InvalidSettingsError);
  });
});
