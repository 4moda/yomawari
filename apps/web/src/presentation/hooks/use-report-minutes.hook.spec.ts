import type { SettingsDto } from "@yomawari/shared/settings";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsApi } from "../../application/settings-api.port";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { useReportMinutes } from "./use-report-minutes.hook";
import { useSettings } from "./use-settings.hook";

const stored: SettingsDto = {
  intelChannels: [],
  watchRange: 2,
  locale: "en",
  reportMinutes: 30,
};

function setUp(characterId: number | null, get: SettingsApi["get"]) {
  const api: SettingsApi = {
    get,
    update: (value) => Promise.resolve({ kind: "ok", value }),
  };
  return renderHook(() => ({ minutes: useReportMinutes(characterId), settings: useSettings() }), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(SettingsApiProvider, { api, children }),
  });
}

describe("useReportMinutes", () => {
  it("is the default until the character's setting is read, and follows a save", async () => {
    const { result } = setUp(91, () => Promise.resolve({ kind: "ok", value: stored }));
    expect(result.current.minutes).toBe(10);
    await act(() => Promise.resolve());
    expect(result.current.minutes).toBe(30);

    await act(() => result.current.settings.save({ ...stored, reportMinutes: 5 }));

    expect(result.current.minutes).toBe(5);
  });

  it("stays the default when the settings cannot be read", async () => {
    const { result } = setUp(91, () => Promise.reject(new Error("down")));
    await act(() => Promise.resolve());

    expect(result.current.minutes).toBe(10);
  });

  it("is the default while logged out", async () => {
    const get = vi.fn<SettingsApi["get"]>(() =>
      Promise.resolve({ kind: "error", code: "unauthorized" }),
    );
    const { result } = setUp(null, get);
    await act(() => Promise.resolve());

    expect(result.current.minutes).toBe(10);
    // Only the settings page's own read.
    expect(get).toHaveBeenCalledTimes(1);
  });
});
