import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { AuthApi } from "../../application/auth-api.port";
import { AuthApiProvider } from "../providers/auth-api.provider";
import type { ApiResult } from "../../application/api-result.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { SettingsApiProvider, useSavedSettings } from "../providers/settings-api.provider";
import { useSettings } from "./use-settings.hook";

const initial: SettingsDto = {
  intelChannels: ["Delve Intel"],
  watchRange: 2,
  reportMinutes: 10,
  alertJumps: 5,
  alertSound: true,
  theme: "dark",
  locale: "en",
};
const updated: SettingsDto = {
  intelChannels: ["Delve Intel", "Querious Intel"],
  watchRange: 5,
  reportMinutes: 10,
  alertJumps: 5,
  alertSound: true,
  theme: "dark",
  locale: "en",
};

function authFor(createdAt: string): AuthApi {
  return {
    me: () =>
      Promise.resolve({
        kind: "ok",
        value: {
          loginAvailable: true,
          session: {
            characterId: 91000001,
            characterName: "Some Pilot",
            scopes: [],
            createdAt,
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          },
        },
      }),
    logout: () => Promise.resolve({ kind: "ok", value: undefined }),
  };
}

function render(api: SettingsApi) {
  let auth = authFor("2026-12-08T12:00:00.000Z");
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(AuthApiProvider, {
      api: auth,
      children: createElement(SettingsApiProvider, { api, children }),
    });
  const view = renderHook(() => ({ ...useSettings(), published: useSavedSettings().saved }), {
    wrapper,
  });
  return {
    ...view,
    newSession: () => {
      auth = authFor("2026-12-09T12:00:00.000Z");
      view.rerender();
    },
  };
}

describe("useSettings", () => {
  it("loads settings on mount", async () => {
    const { result } = render({
      get: () => Promise.resolve({ kind: "ok", value: initial }),
      update: () => Promise.reject(new Error("not used")),
    });

    expect(result.current.state).toEqual({ status: "loading" });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });
    expect(result.current.saveState).toBe("idle");
  });

  it("reports unauthorized when GET returns 401", async () => {
    const { result } = render({
      get: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
      update: () => Promise.reject(new Error("not used")),
    });

    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "unauthorized" });
    });
  });

  it.each([
    ["an error answer", () => Promise.resolve({ kind: "error", code: "internal" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])("reports failed after %s and reloads on request", async (_name, firstGet) => {
    const get = vi
      .fn<SettingsApi["get"]>()
      .mockImplementationOnce(firstGet)
      .mockResolvedValueOnce({ kind: "ok", value: initial });
    const { result } = render({ get, update: () => Promise.reject(new Error("not used")) });

    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "failed" });
    });

    act(() => {
      result.current.reload();
    });
    expect(result.current.state).toEqual({ status: "loading" });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("saves settings and updates state from the response", async () => {
    let finish: (value: ApiResult<SettingsDto>) => void = () => undefined;
    const update = vi.fn<SettingsApi["update"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result } = render({
      get: () => Promise.resolve({ kind: "ok", value: initial }),
      update,
    });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });

    let pending: Promise<SettingsDto | null> = Promise.resolve(null);
    act(() => {
      pending = result.current.save(updated);
    });
    expect(result.current.saveState).toBe("saving");

    await act(async () => {
      finish({ kind: "ok", value: updated });
      expect(await pending).toEqual(updated);
    });

    expect(result.current.state).toEqual({ status: "ok", value: updated });
    expect(result.current.saveState).toBe("saved");

    act(() => {
      result.current.clearSaveState();
    });
    expect(result.current.saveState).toBe("idle");
  });

  it("discards an old save even when the same character has signed in again", async () => {
    let finish: (value: ApiResult<SettingsDto>) => void = () => undefined;
    const delayed = new Promise<ApiResult<SettingsDto>>((resolve) => {
      finish = resolve;
    });
    const get = vi
      .fn<SettingsApi["get"]>()
      .mockResolvedValueOnce({ kind: "ok", value: initial })
      .mockResolvedValue({ kind: "ok", value: { ...initial, watchRange: 4 } });
    const update = vi
      .fn<SettingsApi["update"]>()
      .mockReturnValueOnce(delayed)
      .mockImplementation((_id, next) => Promise.resolve({ kind: "ok", value: next }));
    const { result, newSession } = render({ get, update });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });
    let awaiting: Promise<SettingsDto | null> = Promise.resolve(null);
    act(() => {
      awaiting = result.current.save(updated);
    });
    expect(result.current.saveState).toBe("saving");

    act(newSession);
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: { ...initial, watchRange: 4 } });
    });
    expect(result.current.saveState).toBe("idle");
    const latest = { ...initial, watchRange: 6 };
    await act(() => result.current.save(latest).then(() => undefined));

    await act(async () => {
      finish({ kind: "ok", value: updated });
      expect(await awaiting).toBeNull();
    });
    expect(result.current.state).toEqual({ status: "ok", value: latest });
    expect(result.current.published).toEqual(latest);
    expect(result.current.saveState).toBe("saved");
  });

  it("transitions to unauthorized if save returns unauthorized", async () => {
    const { result } = render({
      get: () => Promise.resolve({ kind: "ok", value: initial }),
      update: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
    });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });

    let saved: SettingsDto | null = initial;
    await act(async () => {
      saved = await result.current.save(updated);
    });

    expect(saved).toBeNull();
    expect(result.current.state).toEqual({ status: "unauthorized" });
    expect(result.current.saveState).toBe("unauthorized");
  });

  it.each([
    ["an error answer", () => Promise.resolve({ kind: "error", code: "badRequest" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])("keeps the loaded state and reports save error on %s", async (_name, update) => {
    const { result } = render({
      get: () => Promise.resolve({ kind: "ok", value: initial }),
      update,
    });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });

    let saved: SettingsDto | null = initial;
    await act(async () => {
      saved = await result.current.save(updated);
    });

    expect(saved).toBeNull();
    expect(result.current.state).toEqual({ status: "ok", value: initial });
    expect(result.current.saveState).toBe("error");
  });
});
