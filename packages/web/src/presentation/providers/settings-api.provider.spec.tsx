import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { SettingsApi } from "../../application/settings-api.port";
import { SettingsApiProvider, useSavedSettings, useSettingsApi } from "./settings-api.provider";

const defaults: SettingsDto = {
  intelChannels: [],
  watchRange: 2,
  locale: "en",
  reportMinutes: 10,
  alertJumps: 5,
  alertSound: true,
};
const api: SettingsApi = {
  get: () => Promise.resolve({ kind: "ok", value: defaults }),
  update: () => Promise.resolve({ kind: "ok", value: defaults }),
};

describe("SettingsApiProvider", () => {
  it("gives the API to the components below it", () => {
    const { result } = renderHook(() => useSettingsApi(), {
      wrapper: ({ children }) => <SettingsApiProvider api={api}>{children}</SettingsApiProvider>,
    });

    expect(result.current).toBe(api);
  });

  it("tells of a save", () => {
    const { result } = renderHook(() => useSavedSettings(), {
      wrapper: ({ children }) => <SettingsApiProvider api={api}>{children}</SettingsApiProvider>,
    });
    expect(result.current.saved).toBeNull();

    act(() => {
      result.current.publish(defaults);
    });

    expect(result.current.saved).toBe(defaults);
    expect(() => renderHook(() => useSavedSettings())).toThrow(/SettingsApiProvider/);
  });

  it("fails clearly without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); // React logs the thrown error

    expect(() => renderHook(() => useSettingsApi())).toThrow(/SettingsApiProvider/);
    vi.restoreAllMocks();
  });
});
