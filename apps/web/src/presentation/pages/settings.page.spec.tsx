import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { AuthApi } from "../../application/auth-api.port";
import type { ApiResult } from "../../application/map-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { SettingsPage } from "./settings.page";

const defaults: SettingsDto = { intelChannels: [], watchRange: 2, locale: "en" };

function fakeAuth(loginAvailable = true): AuthApi {
  return {
    me: () => Promise.resolve({ kind: "ok", value: { character: null, loginAvailable } }),
    logout: () => Promise.resolve({ kind: "ok", value: { character: null, loginAvailable } }),
  };
}

function fakeSettings(
  getResult: ApiResult<SettingsDto> = { kind: "ok", value: defaults },
  updateImpl: SettingsApi["update"] = (next) => Promise.resolve({ kind: "ok", value: next }),
) {
  return {
    get: vi.fn<SettingsApi["get"]>(() => Promise.resolve(getResult)),
    update: vi.fn<SettingsApi["update"]>(updateImpl),
  };
}

function show(settings: SettingsApi, auth: AuthApi = fakeAuth()) {
  render(<SettingsPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <AuthApiProvider api={auth}>
          <SettingsApiProvider api={settings}>{children}</SettingsApiProvider>
        </AuthApiProvider>
      </I18nProvider>
    ),
  });
}

describe("SettingsPage", () => {
  it("shows its heading and link back to the map, and loading text while fetching", () => {
    const settings: SettingsApi = {
      get: () => new Promise(() => undefined),
      update: () => Promise.reject(new Error("not used")),
    };
    show(settings);

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Settings");
    expect(screen.getByRole("banner").contains(heading)).toBe(true);
    expect(screen.getByRole("link", { name: "Back to the map" }).getAttribute("href")).toBe("#/");
    expect(screen.getByText("Loading settings…")).toBeTruthy();
  });

  it("shows a login-required notice when unauthorized, with a login link only if SSO is available", async () => {
    show(fakeSettings({ kind: "error", code: "unauthorized" }), fakeAuth(true));

    expect(
      await screen.findByText("Log in with EVE Online to view and change your settings."),
    ).toBeTruthy();
    const login = await screen.findByRole("link", { name: "Log in with EVE Online" });
    expect(login.getAttribute("href")).toBe("/api/auth/login");
  });

  it("omits the login link on unauthorized when SSO is not configured", async () => {
    show(fakeSettings({ kind: "error", code: "unauthorized" }), fakeAuth(false));

    expect(
      await screen.findByText("Log in with EVE Online to view and change your settings."),
    ).toBeTruthy();
    await act(async () => {});
    expect(screen.queryByRole("link", { name: "Log in with EVE Online" })).toBeNull();
  });

  it("shows a failure alert and retries loading when Retry is clicked", async () => {
    const settings = fakeSettings({ kind: "error", code: "internal" });
    settings.get.mockResolvedValueOnce({ kind: "error", code: "internal" });
    settings.get.mockResolvedValueOnce({ kind: "ok", value: defaults });
    show(settings);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not load your settings. Try again.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("button", { name: "Save settings" })).toBeTruthy();
    expect(settings.get).toHaveBeenCalledTimes(2);
  });

  it("edits intel channels, watch range and language, saves them, and shows confirmation", async () => {
    let finishSave: (value: ApiResult<SettingsDto>) => void = () => undefined;
    const settings = fakeSettings(
      { kind: "ok", value: { intelChannels: ["Existing Intel"], watchRange: 2, locale: "en" } },
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    show(settings);

    expect(await screen.findByText("Existing Intel")).toBeTruthy();

    // Add a new channel and remove the existing one.
    const input = screen.getByLabelText("Add an intel channel");
    fireEvent.change(input, { target: { value: "Delve Intel" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Existing Intel" }));

    // Change watch range and check language options.
    const watchRange = screen.getByLabelText<HTMLSelectElement>("Watch range");
    fireEvent.change(watchRange, { target: { value: "6" } });
    const locale = screen.getByLabelText<HTMLSelectElement>("Language");
    expect(locale.value).toBe("en");

    // Submit the form.
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(settings.update).toHaveBeenCalledWith({
      intelChannels: ["Delve Intel"],
      watchRange: 6,
      locale: "en",
    });
    const savingButton = screen.getByRole("button", { name: "Saving…" });
    expect(savingButton.hasAttribute("disabled")).toBe(true);

    await act(async () => {
      finishSave({
        kind: "ok",
        value: { intelChannels: ["Delve Intel"], watchRange: 6, locale: "en" },
      });
      await Promise.resolve();
    });

    expect(screen.getByRole("status").textContent).toBe("Settings saved.");
    // Editing again clears the saved confirmation.
    fireEvent.change(watchRange, { target: { value: "3" } });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows an error alert when saving fails", async () => {
    const settings = fakeSettings({ kind: "ok", value: defaults }, () =>
      Promise.resolve({ kind: "error", code: "internal" }),
    );
    show(settings);

    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not save your settings. Try again.",
    );
  });

  it("transitions to unauthorized when saving returns 401", async () => {
    const settings = fakeSettings({ kind: "ok", value: defaults }, () =>
      Promise.resolve({ kind: "error", code: "unauthorized" }),
    );
    show(settings);

    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));

    await waitFor(() => {
      expect(
        screen.getByText("Log in with EVE Online to view and change your settings."),
      ).toBeTruthy();
    });
  });
});
