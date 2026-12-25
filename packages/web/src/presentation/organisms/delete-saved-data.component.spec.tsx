import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthApi } from "../../application/auth-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { AnalyticsProvider } from "../providers/analytics.provider";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { IntelLogsProvider } from "../providers/intel-logs.provider";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { DeleteSavedData } from "./delete-saved-data.component";

const settings: SettingsApi = {
  get: () => Promise.resolve({ kind: "error", code: "internal" }),
  update: () => Promise.reject(new Error("not used")),
};

async function show() {
  const deleteSavedData = vi.fn<NonNullable<AuthApi["deleteSavedData"]>>(() =>
    Promise.resolve({ kind: "ok", value: undefined }),
  );
  const forget = vi.fn(() => Promise.resolve());
  const onDeleted = vi.fn();
  const analytics = {
    choice: () => null,
    choose: vi.fn(),
    forget: vi.fn(),
    count: () => undefined,
    countProblem: () => undefined,
    configure: () => undefined,
    subscribe: () => () => undefined,
  };
  const session = {
    characterId: 91000001,
    characterName: "Some Pilot",
    scopes: [],
    createdAt: "2026-12-08T12:00:00.000Z",
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  };
  const api: AuthApi = {
    me: () => Promise.resolve({ kind: "ok", value: { loginAvailable: true, session } }),
    logout: () => Promise.reject(new Error("not used")),
    deleteSavedData,
  };
  const folders = {
    supported: true,
    remembered: () => Promise.resolve(null),
    choose: () => Promise.resolve(null),
    forget,
  };
  render(
    <I18nProvider>
      <AuthApiProvider api={api}>
        <SettingsApiProvider api={settings}>
          <IntelLogsProvider
            folders={folders}
            api={{ post: () => Promise.reject(new Error("not used")) }}
            timer={{ start: () => () => undefined }}
          >
            <AnalyticsProvider analytics={analytics}>
              <DeleteSavedData onDeleted={onDeleted} />
            </AnalyticsProvider>
          </IntelLogsProvider>
        </SettingsApiProvider>
      </AuthApiProvider>
    </I18nProvider>,
  );
  await act(async () => {});
  return { deleteSavedData, forget, onDeleted, analytics };
}

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
    await Promise.resolve();
  });

describe("DeleteSavedData", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("asks first, and cancelling deletes nothing", async () => {
    const { deleteSavedData, forget } = await show();
    await press("Delete my saved data");
    expect(document.activeElement?.textContent).toBe("Cancel");
    await press("Cancel");

    expect(screen.getByRole("button", { name: "Delete my saved data" })).toBeTruthy();
    expect(forget).not.toHaveBeenCalled();
    expect(deleteSavedData).not.toHaveBeenCalled();
  });

  it("deletes from the server and this browser, but not another app's entries", async () => {
    window.localStorage.setItem("yomawari.map-view", "{}");
    window.localStorage.setItem("intel-deck.auto-open-map", "true");
    window.localStorage.setItem("other", "kept");
    const { deleteSavedData, forget, onDeleted, analytics } = await show();
    await press("Delete my saved data");
    await press("Delete and log out");

    expect(forget).toHaveBeenCalledOnce();
    expect(analytics.forget).toHaveBeenCalledOnce();
    expect(deleteSavedData).toHaveBeenCalledExactlyOnceWith(91000001);
    expect(onDeleted).toHaveBeenCalledOnce();
    expect(Object.keys(window.localStorage)).toEqual(["other"]);
  });

  it("does not show success when the server or the browser fails, and can try again", async () => {
    window.localStorage.setItem("yomawari.map-view", "{}");
    const { deleteSavedData, forget, onDeleted } = await show();
    deleteSavedData.mockResolvedValueOnce({ kind: "error", code: "internal" });
    await press("Delete my saved data");
    await press("Delete and log out");
    expect(screen.getByRole("alert").textContent).toContain("Try again");
    expect(window.localStorage.getItem("yomawari.map-view")).toBe("{}");

    forget.mockRejectedValueOnce(new Error("blocked"));
    await press("Delete and log out");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(deleteSavedData).toHaveBeenCalledOnce();
    expect(onDeleted).not.toHaveBeenCalled();

    await press("Delete and log out");
    expect(onDeleted).toHaveBeenCalledOnce();
  });
});
