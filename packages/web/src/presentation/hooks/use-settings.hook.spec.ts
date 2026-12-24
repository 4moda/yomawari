import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { AuthApi } from "../../application/auth-api.port";
import { AuthApiProvider } from "../providers/auth-api.provider";
import type { ApiResult } from "../../application/api-result.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { SettingsApiProvider, useSavedSettings } from "../providers/settings-api.provider";
import { useCurrentSettings } from "./use-current-settings.hook";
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

/** With `page`, the page behind the dialog reads the settings too, with the first GET. */
function render(api: SettingsApi, page = false) {
  let auth = authFor("2026-12-08T12:00:00.000Z");
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(AuthApiProvider, {
      api: auth,
      children: createElement(SettingsApiProvider, { api, children }),
    });
  const view = renderHook(
    () => {
      useCurrentSettings(page);
      return { ...useSettings(), published: useSavedSettings().saved };
    },
    { wrapper },
  );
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
    expect(result.current.saved).toBeNull();
  });

  describe("while the page already has the settings", () => {
    const second = () => {
      let answer: (value: ApiResult<SettingsDto>) => void = () => undefined;
      const get = vi
        .fn<SettingsApi["get"]>()
        .mockResolvedValue({ kind: "ok", value: initial })
        .mockResolvedValueOnce({ kind: "ok", value: initial })
        .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      const update: SettingsApi["update"] = (_id, value) => Promise.resolve({ kind: "ok", value });
      const view = render({ get, update }, true);
      const finish = (value: ApiResult<SettingsDto>) =>
        act(async () => {
          answer(value);
          await Promise.resolve();
        });
      return { ...view, finish };
    };
    const shows = async ({ result }: ReturnType<typeof second>) => {
      await waitFor(() => {
        expect(result.current.state).toEqual({ status: "ok", value: initial });
      });
    };

    it("shows them at once, and then what the server answers", async () => {
      const view = second();
      await shows(view);
      await view.finish({ kind: "ok", value: updated });
      expect(view.result.current.state).toEqual({ status: "ok", value: updated });
    });

    it("keeps them when the server cannot answer, but not without a session", async () => {
      const failed = second();
      await shows(failed);
      await failed.finish({ kind: "error", code: "unavailable" });
      await shows(failed);

      const loggedOut = second();
      await shows(loggedOut);
      await loggedOut.finish({ kind: "error", code: "unauthorized" });
      expect(loggedOut.result.current.state).toEqual({ status: "unauthorized" });
    });

    it("does not let a late answer undo a saved change", async () => {
      const view = second();
      await shows(view);
      await act(() => view.result.current.change({ watchRange: 5 }));
      await view.finish({ kind: "ok", value: initial });
      expect(view.result.current.state).toEqual({
        status: "ok",
        value: { ...initial, watchRange: 5 },
      });
    });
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

  it("shows a change at once, and tells when it is saved", async () => {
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

    const changed = { ...initial, watchRange: 5 };
    act(() => {
      void result.current.change({ watchRange: 5 });
    });
    expect(result.current.state).toEqual({ status: "ok", value: changed });
    expect(result.current.saved).toBeNull();

    await waitFor(() => {
      expect(update).toHaveBeenCalledExactlyOnceWith(91000001, changed);
    });
    await act(async () => {
      finish({ kind: "ok", value: changed });
      await Promise.resolve();
    });
    expect(result.current.state).toEqual({ status: "ok", value: changed });
    expect(result.current.published).toEqual(changed);
    expect(result.current.saved).toBe("ok");
  });

  it("discards an old save even when the same character has signed in again", async () => {
    let finish: (value: ApiResult<SettingsDto>) => void = () => undefined;
    const second = { ...initial, watchRange: 4 };
    const get = vi
      .fn<SettingsApi["get"]>()
      .mockResolvedValueOnce({ kind: "ok", value: initial })
      .mockResolvedValueOnce({ kind: "ok", value: initial })
      .mockResolvedValue({ kind: "ok", value: second });
    const update = vi.fn<SettingsApi["update"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { result, newSession } = render({ get, update });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });
    act(() => {
      void result.current.change({ watchRange: 5 });
    });
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });

    act(newSession);
    await waitFor(() => {
      expect(get).toHaveBeenCalledTimes(3);
    });
    await act(async () => {
      finish({ kind: "ok", value: updated });
      await Promise.resolve();
    });
    expect(result.current.state).toEqual({ status: "ok", value: second });
    expect(result.current.published).toBeNull();
    expect(result.current.saved).toBeNull();
  });

  it("asks to log in when a save is refused for want of a session", async () => {
    const { result } = render({
      get: () => Promise.resolve({ kind: "ok", value: initial }),
      update: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
    });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });

    await act(() => result.current.change({ watchRange: 5 }));
    expect(result.current.state).toEqual({ status: "unauthorized" });
  });

  it.each([
    ["an error answer", () => Promise.resolve({ kind: "error", code: "badRequest" } as const)],
    ["a rejection", () => Promise.reject(new Error("offline"))],
  ])("goes back to what is saved on %s", async (_name, update) => {
    const { result } = render({
      get: () => Promise.resolve({ kind: "ok", value: initial }),
      update,
    });
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: "ok", value: initial });
    });

    await act(() => result.current.change({ watchRange: 5 }));
    expect(result.current.state).toEqual({ status: "ok", value: initial });
    expect(result.current.saved).toBe("failed");
  });
});
