import { act, renderHook, waitFor } from "@testing-library/react";
import type { SettingsDto } from "@yomawari/shared/settings";
import { createElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import type { ApiResult } from "../../application/api-result.port";
import type { AuthApi } from "../../application/auth-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { SettingsApiProvider, useSavedSettings } from "../providers/settings-api.provider";
import { useChangeSettings } from "./use-change-settings.hook";

const auth: AuthApi = {
  me: () =>
    Promise.resolve({
      kind: "ok",
      value: {
        loginAvailable: true,
        session: {
          characterId: 91000001,
          characterName: "Some Pilot",
          scopes: [],
          createdAt: "2026-12-08T12:00:00.000Z",
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      },
    }),
  logout: () => Promise.resolve({ kind: "ok", value: undefined }),
};

async function start() {
  let stored: SettingsDto = {
    intelChannels: [],
    watchRange: 2,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
    theme: "dark",
  };
  const update = vi.fn<SettingsApi["update"]>((_id, next) => {
    stored = next;
    return Promise.resolve({ kind: "ok", value: next });
  });
  const api: SettingsApi = { get: () => Promise.resolve({ kind: "ok", value: stored }), update };
  const { result } = renderHook(() => ({ ...useChangeSettings(), saved: useSavedSettings() }), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(AuthApiProvider, {
        api: auth,
        children: createElement(SettingsApiProvider, { api, children }),
      }),
  });
  await waitFor(() => {
    expect(result.current.saved.owner).toBeTruthy();
  });
  return {
    result,
    update,
    stored: () => stored,
    elsewhere: (fields: Partial<SettingsDto>) => {
      stored = { ...stored, ...fields };
    },
  };
}

it("shows a change at once and keeps what was changed elsewhere", async () => {
  const { result, stored, elsewhere } = await start();
  elsewhere({ intelChannels: ["North Intel"] });

  let done: Promise<ApiResult<SettingsDto> | null> | undefined;
  act(() => {
    done = result.current.change({ alertSound: false });
  });
  expect(result.current.pending).toEqual({ alertSound: false });

  await act(async () => {
    expect(await done).toMatchObject({ kind: "ok" });
  });
  expect(stored()).toMatchObject({ alertSound: false, intelChannels: ["North Intel"] });
  expect(result.current.pending).toEqual({});
  expect(result.current.saved.current?.alertSound).toBe(false);
});

it("saves quick changes one after another", async () => {
  const { result, stored, update } = await start();

  await act(async () => {
    const first = result.current.change({ alertSound: false, reportMinutes: 30 });
    const second = result.current.change({ alertSound: true });
    expect(await Promise.all([first, second])).toMatchObject([{ kind: "ok" }, { kind: "ok" }]);
  });
  expect(update).toHaveBeenCalledTimes(2);
  expect(stored()).toMatchObject({ alertSound: true, reportMinutes: 30 });
});

it("takes a change back when it cannot be saved", async () => {
  const { result, update } = await start();
  update.mockRejectedValueOnce(new Error("offline"));

  await act(async () => {
    expect(await result.current.change({ alertSound: false })).toMatchObject({ kind: "error" });
  });
  expect(result.current.pending).toEqual({});
});
