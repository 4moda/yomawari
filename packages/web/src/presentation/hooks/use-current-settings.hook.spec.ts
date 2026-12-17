import { act, renderHook } from "@testing-library/react";
import type { SettingsDto } from "@yomawari/shared/settings";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsApi } from "../../application/settings-api.port";
import { SettingsApiProvider, useSavedSettings } from "../providers/settings-api.provider";
import {
  SETTINGS_REREAD_MS,
  SETTINGS_RETRY_MS,
  useCurrentSettings,
} from "./use-current-settings.hook";

const stored: SettingsDto = {
  intelChannels: ["North Intel"],
  watchRange: 2,
  locale: "en",
  reportMinutes: 15,
  alertJumps: 5,
  alertSound: true,
};
const emptied: SettingsDto = { ...stored, intelChannels: [] };

function setUp(characterId: number | null = 91000001, failFirst = false) {
  const get = vi.fn<SettingsApi["get"]>(() => Promise.resolve({ kind: "ok", value: stored }));
  // Before the render: the first read is made at once.
  if (failFirst) get.mockResolvedValueOnce({ kind: "error", code: "internal" });
  const api: SettingsApi = {
    get,
    update: (_characterId, next) => Promise.resolve({ kind: "ok", value: next }),
  };
  const rendered = renderHook(
    () => ({
      ...useCurrentSettings(characterId),
      publish: useSavedSettings().publish,
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(SettingsApiProvider, { api, children }),
    },
  );
  return { ...rendered, get };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useCurrentSettings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads nothing while logged out", async () => {
    const { result, get } = setUp(null);
    await wait(SETTINGS_REREAD_MS);

    expect(result.current.settings).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it("tries a failed read again", async () => {
    const { result } = setUp(91000001, true);
    await wait(0);
    expect(result.current.settings).toBeNull();

    await wait(SETTINGS_RETRY_MS);

    expect(result.current.settings).toEqual(stored);
  });

  it("follows a change made elsewhere, after a while or when the page is looked at", async () => {
    const { result, get } = setUp();
    await wait(0);
    const first = result.current.settings;
    await wait(SETTINGS_REREAD_MS);
    expect(result.current.settings).toBe(first);

    get.mockResolvedValue({ kind: "ok", value: emptied });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });

    expect(result.current.settings).toEqual(emptied);
  });

  it("follows a save at once, and a later read over it", async () => {
    const { result, get } = setUp();
    await wait(0);
    get.mockImplementation(() => new Promise(() => undefined));

    act(() => {
      result.current.publish(emptied);
    });
    expect(result.current.settings).toEqual(emptied);

    get.mockResolvedValue({ kind: "ok", value: stored });
    await act(() => result.current.reload().then(() => undefined));
    expect(result.current.settings).toEqual(stored);
  });
});
