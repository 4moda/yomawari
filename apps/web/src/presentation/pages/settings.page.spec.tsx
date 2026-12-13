import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { AuthApi } from "../../application/auth-api.port";
import type { ApiResult } from "../../application/map-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { IntelLogsProvider } from "../providers/intel-logs.provider";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { SettingsPage } from "./settings.page";

const defaults: SettingsDto = { intelChannels: [], watchRange: 2, locale: "en", reportMinutes: 10 };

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

// A browser without folder access: nothing is read or sent.
const noLogs = {
  folders: {
    supported: false,
    remembered: () => Promise.resolve(null),
    choose: () => Promise.resolve(null),
  },
  api: { post: () => Promise.reject(new Error("not used")) },
  timer: { start: () => () => undefined },
};

function show(settings: SettingsApi, auth: AuthApi = fakeAuth()) {
  render(<SettingsPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <AuthApiProvider api={auth}>
          <SettingsApiProvider api={settings}>
            <IntelLogsProvider {...noLogs}>{children}</IntelLogsProvider>
          </SettingsApiProvider>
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
      {
        kind: "ok",
        value: {
          intelChannels: ["Existing Intel"],
          watchRange: 2,
          locale: "en",
          reportMinutes: 10,
        },
      },
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    show(settings);

    expect(await screen.findByText("Existing Intel")).toBeTruthy();

    // Help texts are linked to the selects via aria-describedby.
    const watchRange = screen.getByLabelText<HTMLSelectElement>("Watch range");
    const watchRangeHelp = screen.getByText("Jumps from a route to watch for threats.");
    expect(watchRange.getAttribute("aria-describedby")).toBe(watchRangeHelp.id);
    const locale = screen.getByLabelText<HTMLSelectElement>("Language");
    const localeHelp = screen.getByText(
      "Display language. Times are always shown in EVE Time (UTC).",
    );
    expect(locale.getAttribute("aria-describedby")).toBe(localeHelp.id);

    // Add a new channel and remove the existing one.
    const input = screen.getByLabelText("Add an intel channel");
    fireEvent.change(input, { target: { value: "Delve Intel" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Existing Intel" }));

    // Change watch range and check language options.
    fireEvent.change(watchRange, { target: { value: "6" } });
    const duration = screen.getByLabelText<HTMLSelectElement>("Enemy report duration");
    expect(duration.value).toBe("10");
    expect([...duration.options].map(({ text }) => text)).toEqual([
      "5 minutes",
      "10 minutes",
      "15 minutes",
      "30 minutes",
    ]);
    fireEvent.change(duration, { target: { value: "30" } });
    expect(locale.value).toBe("en");

    // Submit the form.
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(settings.update).toHaveBeenCalledWith({
      intelChannels: ["Delve Intel"],
      watchRange: 6,
      reportMinutes: 30,
      locale: "en",
    });
    const savingButton = screen.getByRole("button", { name: "Saving…" });
    expect(savingButton.hasAttribute("disabled")).toBe(true);

    await act(async () => {
      finishSave({
        kind: "ok",
        value: { intelChannels: ["Delve Intel"], watchRange: 6, locale: "en", reportMinutes: 30 },
      });
      await Promise.resolve();
    });

    expect(screen.getByRole("status").textContent).toBe("Settings saved.");
    // Typing into the channel draft clears the saved confirmation too.
    fireEvent.change(input, { target: { value: "Querious" } });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("includes a valid pending channel draft when saving without clicking Add first", async () => {
    const settings = fakeSettings({
      kind: "ok",
      value: { intelChannels: ["Existing Intel"], watchRange: 2, locale: "en", reportMinutes: 10 },
    });
    show(settings);

    const input = await screen.findByLabelText<HTMLInputElement>("Add an intel channel");
    fireEvent.change(input, { target: { value: "  Delve Intel  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(settings.update).toHaveBeenCalledWith({
      intelChannels: ["Existing Intel", "Delve Intel"],
      watchRange: 2,
      reportMinutes: 10,
      locale: "en",
    });
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(input.value).toBe("");
    expect(screen.getByText("Delve Intel")).toBeTruthy();
  });

  it("blocks saving and focuses the channel input when a pending draft is invalid", async () => {
    const settings = fakeSettings({
      kind: "ok",
      value: { intelChannels: ["Existing Intel"], watchRange: 2, locale: "en", reportMinutes: 10 },
    });
    show(settings);

    const input = await screen.findByLabelText<HTMLInputElement>("Add an intel channel");
    fireEvent.change(input, { target: { value: "existing intel" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(settings.update).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("That channel is already in the list.");
    expect(document.activeElement).toBe(input);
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
