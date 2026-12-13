import { act, renderHook } from "@testing-library/react";
import type { SettingsDto } from "@yomawari/shared/settings";
import { createElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { SettingsApi } from "../../application/settings-api.port";
import { SettingsApiProvider, useSavedSettings } from "../providers/settings-api.provider";
import { useCurrentSettings } from "./use-current-settings.hook";

const stored: SettingsDto = {
  intelChannels: ["North Intel"],
  watchRange: 2,
  locale: "en",
  reportMinutes: 15,
};
const api: SettingsApi = {
  get: () => Promise.resolve({ kind: "ok", value: stored }),
  update: (next) => Promise.resolve({ kind: "ok", value: next }),
};
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(SettingsApiProvider, { api, children });

describe("useCurrentSettings", () => {
  it("is null while logged out", () => {
    const { result } = renderHook(() => useCurrentSettings(null), { wrapper });

    expect(result.current).toBeNull();
  });

  it("reads the settings, then follows a save", async () => {
    const { result } = renderHook(
      () => ({ settings: useCurrentSettings(91000001), publish: useSavedSettings().publish }),
      { wrapper },
    );
    await act(async () => {});
    expect(result.current.settings).toEqual(stored);

    act(() => {
      result.current.publish({ ...stored, intelChannels: [] });
    });

    expect(result.current.settings?.intelChannels).toEqual([]);
  });
});
