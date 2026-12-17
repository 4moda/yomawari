import { createElement, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { ApiResult } from "../../application/map-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { useSettings } from "./use-settings.hook";

const initial: SettingsDto = {
  intelChannels: ["Delve Intel"],
  watchRange: 2,
  reportMinutes: 10,
  alertJumps: 5,
  alertSound: true,
  locale: "en",
};
const updated: SettingsDto = {
  intelChannels: ["Delve Intel", "Querious Intel"],
  watchRange: 5,
  reportMinutes: 10,
  alertJumps: 5,
  alertSound: true,
  locale: "en",
};

function render(api: SettingsApi, characterId: number | null | undefined = 91000001) {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(SettingsApiProvider, { api, children });
  return renderHook(() => useSettings(characterId), { wrapper });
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
