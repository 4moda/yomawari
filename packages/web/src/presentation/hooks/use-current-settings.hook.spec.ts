import { act, renderHook } from "@testing-library/react";
import type { SettingsDto } from "@yomawari/shared/settings";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import type { ApiResult } from "../../application/api-result.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { SettingsApiProvider, useSavedSettings } from "../providers/settings-api.provider";
import { useCurrentSettings } from "./use-current-settings.hook";

const stored: SettingsDto = {
  intelChannels: ["North Intel"],
  watchRange: 2,
  locale: "en",
  reportMinutes: 15,
  alertJumps: 5,
  alertSound: true,
  theme: "dark",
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
  const authFor = (id: number | null): AuthApi => ({
    me: () =>
      Promise.resolve({
        kind: "ok",
        value: {
          loginAvailable: true,
          session:
            id === null
              ? null
              : {
                  characterId: id,
                  characterName: "Some Pilot",
                  scopes: [],
                  createdAt: "2026-12-08T12:00:00.000Z",
                  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
                },
        },
      }),
    logout: () => Promise.resolve({ kind: "ok", value: undefined }),
  });
  let auth = authFor(characterId);
  const rendered = renderHook(
    () => ({
      primary: useCurrentSettings(),
      secondary: useCurrentSettings(),
      notices: useSavedSettings(),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(AuthApiProvider, {
          api: auth,
          children: createElement(SettingsApiProvider, { api, children }),
        }),
    },
  );
  return {
    ...rendered,
    get,
    changeCharacter: (id: number | null) => {
      auth = authFor(id);
      rendered.rerender();
    },
  };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useCurrentSettings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads nothing while logged out", async () => {
    const { result, get } = setUp(null);
    await wait(60_000);

    expect(result.current.primary.settings).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it("recovers from a first read failure without polling after success", async () => {
    const { result, get } = setUp(91000001, true);
    await wait(0);
    expect(result.current.primary.settings).toBeNull();

    await wait(1_000);
    expect(result.current.primary.settings).toEqual(stored);
    expect(get).toHaveBeenCalledTimes(2);
    await wait(61_000);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("cancels initial recovery on logout", async () => {
    const { result, get, changeCharacter } = setUp(91000001, true);
    await wait(0);
    act(() => {
      changeCharacter(null);
    });
    await wait(0);
    await wait(61_000);
    expect(result.current.primary.settings).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("bounds the initial recovery burst", async () => {
    const { result, get } = setUp(91000001, true);
    get.mockResolvedValue({ kind: "error", code: "internal" });
    await wait(0);
    await wait(61_000);
    expect(result.current.primary.settings).toBeNull();
    expect(get).toHaveBeenCalledTimes(4);
  });

  it("keeps last-good settings without retrying a failed revalidation", async () => {
    const { result, get } = setUp();
    await wait(0);
    get.mockResolvedValue({ kind: "error", code: "internal" });
    await act(() => result.current.primary.reload().then(() => undefined));
    await wait(61_000);
    expect(result.current.primary.settings).toEqual(stored);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("keeps shared settings on refocus and reloads on a cross-tab save notification", async () => {
    const channel = new EventTarget();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        addEventListener = channel.addEventListener.bind(channel);
        close() {}
      },
    );
    const { result, get } = setUp();
    await wait(0);
    const first = result.current.primary.settings;
    await wait(60_000);
    expect(result.current.primary.settings).toBe(first);
    expect(get).toHaveBeenCalledTimes(1);
    expect(result.current.secondary.settings).toBe(first);

    get.mockResolvedValue({ kind: "ok", value: emptied });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });

    expect(get).toHaveBeenCalledTimes(1);
    expect(result.current.primary.settings).toBe(first);

    act(() => {
      channel.dispatchEvent(new MessageEvent("message", { data: "settings-invalidated" }));
    });
    await wait(0);
    expect(get).toHaveBeenCalledTimes(2);
    expect(result.current.primary.settings).toEqual(emptied);
    expect(result.current.secondary.settings).toEqual(emptied);
  });

  it("never exposes the previous character’s save or unfinished read after a change", async () => {
    const { result, get, changeCharacter } = setUp();
    await wait(0);
    const { owner, publish } = result.current.notices;
    const key = owner?.key;
    if (key === undefined) throw new Error("Expected a session");
    act(() => {
      publish(key, emptied);
    });
    expect(result.current.primary.settings).toBe(emptied);

    let finishOld: (value: ApiResult<SettingsDto>) => void = () => undefined;
    const old = new Promise<ApiResult<SettingsDto>>((resolve) => {
      finishOld = resolve;
    });
    get.mockReturnValueOnce(old);
    const pending = result.current.primary.reload();
    const other: SettingsDto = { ...stored, intelChannels: ["Other Pilot Intel"] };
    let finishNext: (value: ApiResult<SettingsDto>) => void = () => undefined;
    const next = new Promise<ApiResult<SettingsDto>>((resolve) => {
      finishNext = resolve;
    });
    get.mockReturnValueOnce(next);
    act(() => {
      changeCharacter(91000002);
    });
    await wait(0);
    expect(result.current.primary.settings).toBeNull();

    await act(async () => {
      finishNext({ kind: "ok", value: other });
      await next;
    });
    expect(result.current.primary.settings).toEqual(other);
    await act(async () => {
      finishOld({ kind: "ok", value: stored });
      expect(await pending).toBeNull();
    });
    expect(result.current.primary.settings).toEqual(other);
  });

  it("follows a save at once, and a later read over it", async () => {
    const { result, get } = setUp();
    await wait(0);
    get.mockImplementation(() => new Promise(() => undefined));

    act(() => {
      const { owner, publish } = result.current.notices;
      const key = owner?.key;
      if (key === undefined) throw new Error("Expected a session");
      publish(key, emptied);
    });
    expect(result.current.primary.settings).toEqual(emptied);
    expect(result.current.secondary.settings).toEqual(emptied);

    get.mockResolvedValue({ kind: "ok", value: stored });
    await act(() => result.current.primary.reload().then(() => undefined));
    expect(result.current.primary.settings).toEqual(stored);
  });
});
