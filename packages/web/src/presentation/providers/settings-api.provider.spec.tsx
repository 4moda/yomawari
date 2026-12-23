import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { AuthApi } from "../../application/auth-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { AuthApiProvider } from "./auth-api.provider";
import { SettingsApiProvider, useSavedSettings, useSettingsApi } from "./settings-api.provider";

const defaults: SettingsDto = {
  intelChannels: [],
  watchRange: 2,
  locale: "en",
  reportMinutes: 10,
  alertJumps: 5,
  alertSound: true,
  theme: "dark",
};
const api: SettingsApi = {
  get: () => Promise.resolve({ kind: "ok", value: defaults }),
  update: () => Promise.resolve({ kind: "ok", value: defaults }),
};

const auth: AuthApi = {
  me: () =>
    Promise.resolve({
      kind: "ok",
      value: {
        loginAvailable: true,
        session: {
          characterId: 91000001,
          characterName: "Test Pilot",
          scopes: [],
          createdAt: "2026-12-08T12:00:00.000Z",
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      },
    }),
  logout: () => Promise.resolve({ kind: "ok", value: undefined }),
};

describe("SettingsApiProvider", () => {
  it("gives the API to the components below it", async () => {
    const { result } = renderHook(() => useSettingsApi(), {
      wrapper: ({ children }) => (
        <AuthApiProvider api={auth}>
          <SettingsApiProvider api={api}>{children}</SettingsApiProvider>
        </AuthApiProvider>
      ),
    });

    expect(await result.current.get(91000001)).toEqual({ kind: "ok", value: defaults });
    await act(async () => {});
  });

  it("tells of a save", async () => {
    const { result } = renderHook(() => useSavedSettings(), {
      wrapper: ({ children }) => (
        <AuthApiProvider api={auth}>
          <SettingsApiProvider api={api}>{children}</SettingsApiProvider>
        </AuthApiProvider>
      ),
    });
    expect(result.current.saved).toBeNull();

    await waitFor(() => {
      expect(result.current.owner?.key).toBeDefined();
    });
    act(() => {
      result.current.publish("wrong-session", { ...defaults, watchRange: 5 });
    });
    expect(result.current.saved).toBeNull();
    act(() => {
      result.current.publish(result.current.owner?.key ?? "", defaults);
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
