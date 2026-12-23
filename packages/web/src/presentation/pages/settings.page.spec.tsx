import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { AuthApi } from "../../application/auth-api.port";
import type { ApiResult } from "../../application/api-result.port";
import type { SettingsApi } from "../../application/settings-api.port";
import { AlertsProvider } from "../providers/alerts.provider";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { IntelLogsProvider } from "../providers/intel-logs.provider";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { SettingsPage } from "./settings.page";

const sound = {
  ready: () => true,
  unlock: vi.fn(),
  subscribe: () => () => undefined,
  play: vi.fn(),
  volume: () => 50,
  setVolume: vi.fn(),
  tryOut: vi.fn(),
};

const defaults: SettingsDto = {
  intelChannels: [],
  watchRange: 2,
  locale: "en",
  reportMinutes: 10,
  alertJumps: 5,
  alertSound: true,
  theme: "dark",
};

function fakeAuth(loginAvailable = true): AuthApi {
  return {
    me: () =>
      Promise.resolve({
        kind: "ok",
        value: {
          loginAvailable,
          session: {
            characterId: 91000001,
            characterName: "Some Pilot",
            scopes: [],
            createdAt: "2026-12-08T12:00:00.000Z",
            expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          },
        },
      }),
    logout: () => Promise.resolve({ kind: "ok", value: undefined }),
  };
}

function fakeSettings(
  getResult: ApiResult<SettingsDto> = { kind: "ok", value: defaults },
  updateImpl: SettingsApi["update"] = (_characterId, next) =>
    Promise.resolve({ kind: "ok", value: next }),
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
    forget: () => Promise.resolve(),
  },
  api: { post: () => Promise.reject(new Error("not used")) },
  timer: { start: () => () => undefined },
};

function show(settings: SettingsApi, auth: AuthApi = fakeAuth()) {
  const onClose = vi.fn();
  const view = render(<SettingsPage open onClose={onClose} onDeleted={vi.fn()} />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <AuthApiProvider api={auth}>
          <SettingsApiProvider api={settings}>
            <AlertsProvider timer={{ start: () => () => undefined }} sound={sound}>
              <IntelLogsProvider {...noLogs}>{children}</IntelLogsProvider>
            </AlertsProvider>
          </SettingsApiProvider>
        </AuthApiProvider>
      </I18nProvider>
    ),
  });
  return { ...view, onClose };
}

/** A click on the backdrop: the press and the release on the dialog itself. */
function clickBeside() {
  const dialog = screen.getByRole("dialog");
  fireEvent.pointerDown(dialog);
  fireEvent.pointerUp(dialog);
  fireEvent.click(dialog);
}

const category = (name: string) => screen.getByRole("button", { name });

describe("SettingsPage", () => {
  it("is a dialog with its title and close button, and loading text while fetching", () => {
    const settings: SettingsApi = {
      get: () => new Promise(() => undefined),
      update: () => Promise.reject(new Error("not used")),
    };
    const { onClose } = show(settings);

    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Settings");
    expect(screen.getByText("Loading settings…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers to delete the saved data under General, except for a local account", async () => {
    const name = "Delete my saved data";
    const view = show(fakeSettings());
    await screen.findByRole("combobox", { name: "Add an intel channel" });
    expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(category("General"));
    expect(screen.getByRole("button", { name })).toBeTruthy();
    view.unmount();

    const auth = fakeAuth();
    show(fakeSettings(), {
      ...auth,
      me: async () => {
        const me = await auth.me();
        return me.kind === "ok"
          ? { kind: "ok", value: { ...me.value, accountSetupAvailable: true } }
          : me;
      },
    });
    await screen.findByRole("combobox", { name: "Add an intel channel" });
    fireEvent.click(category("General"));
    expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("opens the terms to read over the settings, and comes back to them", async () => {
    const { onClose } = show(fakeSettings());
    fireEvent.click(await screen.findByRole("button", { name: "General" }));
    fireEvent.click(screen.getByRole("button", { name: "Terms of use" }));
    const terms = screen.getByRole("dialog", { name: "Terms of use" });
    expect(within(terms).queryByRole("button", { name: "I agree" })).toBeNull();
    fireEvent.click(within(terms).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Terms of use" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("links to the about page (with the CCP notice) under General", async () => {
    show(fakeSettings());
    fireEvent.click(await screen.findByRole("button", { name: "General" }));

    expect(screen.getByRole("link", { name: "About and licences" }).getAttribute("href")).toBe(
      "#/about",
    );
  });

  it("shows one category at a time and keeps the others' edits", async () => {
    show(fakeSettings());

    const input = await screen.findByRole("combobox", { name: "Add an intel channel" });
    expect(category("Intel").getAttribute("aria-current")).toBe("true");
    expect(screen.getAllByRole("combobox")).toEqual([input]);

    fireEvent.click(category("Reports"));
    expect(category("Reports").getAttribute("aria-current")).toBe("true");
    expect(screen.queryByRole("combobox", { name: "Add an intel channel" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Watch range" }), {
      target: { value: "6" },
    });

    fireEvent.click(category("General"));
    expect(screen.getByRole("combobox", { name: "Language" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Watch range" })).toBeNull();

    fireEvent.click(category("Reports"));
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Watch range" }).value).toBe(
      "6",
    );
    fireEvent.click(category("Intel"));
    expect(screen.getByRole("combobox", { name: "Add an intel channel" })).toBe(input);
  });

  it("closes on a click beside it, but not on one inside or a drag across its edge", async () => {
    const { onClose } = show(fakeSettings());
    const save = await screen.findByRole("button", { name: "Save settings" });

    // Dragged out of the dialog, then into it: both clicks have the dialog as their target.
    fireEvent.pointerDown(save);
    fireEvent.pointerUp(screen.getByRole("dialog"));
    fireEvent.click(screen.getByRole("dialog"));
    fireEvent.pointerDown(screen.getByRole("dialog"));
    fireEvent.pointerUp(save);
    fireEvent.click(screen.getByRole("dialog"));
    fireEvent.pointerDown(screen.getByRole("heading", { level: 2 }));
    fireEvent.click(screen.getByRole("heading", { level: 2 }));
    expect(onClose).not.toHaveBeenCalled();

    clickBeside();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps unsaved edits from a click beside it, until they are saved or undone", async () => {
    const { onClose } = show(fakeSettings());
    const input = await screen.findByLabelText("Add an intel channel");

    fireEvent.change(input, { target: { value: "Delve" } });
    clickBeside();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(category("Reports"));
    const range = screen.getByLabelText("Watch range");
    fireEvent.change(range, { target: { value: "6" } });
    clickBeside();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByRole("status");
    clickBeside();
    expect(onClose).toHaveBeenCalledTimes(1);

    // The close button closes also with unsaved edits.
    fireEvent.change(range, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("asks to close when the browser closed it (Esc)", () => {
    const { onClose } = show(fakeSettings());

    act(() => {
      screen.getByRole<HTMLDialogElement>("dialog").close();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores the close event of its own close() that arrives late", () => {
    const { onClose, rerender } = show(fakeSettings());
    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    // Reopened before the event of an earlier close() arrived.
    fireEvent(dialog, new Event("close"));
    // Closed by the page, and asked for again before it could reopen.
    rerender(<SettingsPage open={false} onClose={onClose} onDeleted={vi.fn()} />);
    fireEvent(dialog, new Event("close"));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("goes back to the channel input from another category when the draft is invalid", async () => {
    const settings = fakeSettings();
    show(settings);
    const input = await screen.findByLabelText("Add an intel channel");
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.click(category("General"));

    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(category("Intel").getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(input);
    expect(settings.update).not.toHaveBeenCalled();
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

  it("edits intel channels, watch range and theme, saves them, and shows confirmation", async () => {
    let finishSave: (value: ApiResult<SettingsDto>) => void = () => undefined;
    const settings = fakeSettings(
      {
        kind: "ok",
        value: {
          intelChannels: ["Existing Intel"],
          watchRange: 2,
          locale: "en",
          reportMinutes: 10,
          alertJumps: 5,
          alertSound: true,
          theme: "dark",
        },
      },
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    show(settings);

    expect(await screen.findByText("Existing Intel")).toBeTruthy();

    // Help texts are linked to the selects via aria-describedby (also in a hidden category).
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
    const duration = screen.getByLabelText<HTMLSelectElement>("Report duration");
    expect(duration.value).toBe("10");
    expect([...duration.options].map(({ text }) => text)).toEqual([
      "5 minutes",
      "10 minutes",
      "15 minutes",
      "30 minutes",
    ]);
    fireEvent.change(duration, { target: { value: "30" } });
    const theme = screen.getByLabelText<HTMLSelectElement>("Theme");
    expect([...theme.options].map(({ text }) => text)).toEqual(["Dark", "Light"]);
    expect(theme.value).toBe("dark");
    fireEvent.change(theme, { target: { value: "light" } });
    expect(locale.value).toBe("en");

    // Submit the form.
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(settings.update).toHaveBeenCalledWith(91000001, {
      intelChannels: ["Delve Intel"],
      watchRange: 6,
      reportMinutes: 30,
      alertJumps: 5,
      alertSound: true,
      theme: "light",
      locale: "en",
    });
    const savingButton = screen.getByRole("button", { name: "Saving…" });
    // Marked as busy but still focusable, and a second press saves nothing more.
    expect(savingButton.getAttribute("aria-disabled")).toBe("true");
    expect(savingButton.hasAttribute("disabled")).toBe(false);
    fireEvent.click(savingButton);
    expect(settings.update).toHaveBeenCalledTimes(1);

    await act(async () => {
      finishSave({
        kind: "ok",
        value: {
          intelChannels: ["Delve Intel"],
          watchRange: 6,
          locale: "en",
          reportMinutes: 30,
          alertJumps: 5,
          alertSound: true,
          theme: "light",
        },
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
      value: {
        intelChannels: ["Existing Intel"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    });
    show(settings);

    const input = await screen.findByLabelText<HTMLInputElement>("Add an intel channel");
    fireEvent.change(input, { target: { value: "  Delve Intel  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(settings.update).toHaveBeenCalledWith(91000001, {
      intelChannels: ["Existing Intel", "Delve Intel"],
      watchRange: 2,
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
      theme: "dark",
      locale: "en",
    });
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(input.value).toBe("");
    expect(screen.getByText("Delve Intel")).toBeTruthy();
  });

  it("blocks saving and focuses the channel input when a pending draft is invalid", async () => {
    const settings = fakeSettings({
      kind: "ok",
      value: {
        intelChannels: ["Existing Intel"],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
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
