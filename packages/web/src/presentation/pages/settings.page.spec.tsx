import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDto } from "@yomawari/shared/settings";
import type { AuthApi } from "../../application/auth-api.port";
import type { ApiResult } from "../../application/api-result.port";
import type { SettingsApi } from "../../application/settings-api.port";
import type { Analytics } from "../../application/analytics.port";
import { AnalyticsProvider } from "../providers/analytics.provider";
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

function show(
  settings: SettingsApi,
  auth: AuthApi = fakeAuth(),
  analytics: Analytics | null = null,
) {
  const onClose = vi.fn();
  const view = render(<SettingsPage open onClose={onClose} onDeleted={vi.fn()} />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <AuthApiProvider api={auth}>
          <SettingsApiProvider api={settings}>
            <AlertsProvider timer={{ start: () => () => undefined }} sound={sound}>
              <IntelLogsProvider {...noLogs}>
                <AnalyticsProvider analytics={analytics}>{children}</AnalyticsProvider>
              </IntelLogsProvider>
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
  it("allows and stops the usage statistics, only where they exist", async () => {
    const choose = vi.fn();
    const analytics: Analytics = {
      choice: () => "allowed",
      choose,
      forget: vi.fn(),
      count: vi.fn(),
      countProblem: vi.fn(),
      configure: vi.fn(),
      subscribe: () => () => undefined,
    };
    const { unmount } = show(fakeSettings(), fakeAuth(), analytics);
    await act(async () => {});
    fireEvent.click(category("General"));
    const statistics = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Usage statistics and personalized ads",
    });
    expect(statistics.checked).toBe(true);
    fireEvent.click(statistics);
    expect(choose).toHaveBeenCalledExactlyOnceWith("refused");
    unmount();

    show(fakeSettings());
    await act(async () => {});
    fireEvent.click(category("General"));
    expect(
      screen.queryByRole("checkbox", { name: "Usage statistics and personalized ads" }),
    ).toBeNull();
  });

  it("counts an added channel, without its name, but not a refused one", async () => {
    const count = vi.fn();
    show(fakeSettings(), fakeAuth(), {
      choice: () => "allowed",
      choose: vi.fn(),
      forget: vi.fn(),
      count,
      countProblem: vi.fn(),
      configure: vi.fn(),
      subscribe: () => () => undefined,
    });
    const input = await screen.findByRole("combobox", { name: "Add an intel channel" });
    const add = screen.getByRole("button", { name: "Add" });
    fireEvent.click(add);
    expect(count).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "North Intel" } });
    fireEvent.click(add);
    expect(count).toHaveBeenCalledExactlyOnceWith("add_intel_channel");
  });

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

  it("shows one category at a time and keeps what was typed in the others", async () => {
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
    const inside = await screen.findByLabelText("Add an intel channel");

    // Dragged out of the dialog, then into it: both clicks have the dialog as their target.
    fireEvent.pointerDown(inside);
    fireEvent.pointerUp(screen.getByRole("dialog"));
    fireEvent.click(screen.getByRole("dialog"));
    fireEvent.pointerDown(screen.getByRole("dialog"));
    fireEvent.pointerUp(inside);
    fireEvent.click(screen.getByRole("dialog"));
    fireEvent.pointerDown(screen.getByRole("heading", { level: 2 }));
    fireEvent.click(screen.getByRole("heading", { level: 2 }));
    expect(onClose).not.toHaveBeenCalled();

    clickBeside();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps a half-typed channel from a click beside it", async () => {
    const { onClose } = show(fakeSettings());
    const input = await screen.findByLabelText("Add an intel channel");

    fireEvent.change(input, { target: { value: "Delve" } });
    clickBeside();
    fireEvent.click(category("Reports"));
    clickBeside();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "" } });
    clickBeside();
    expect(onClose).toHaveBeenCalledTimes(1);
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

    expect(await screen.findByLabelText("Add an intel channel")).toBeTruthy();
    expect(settings.get).toHaveBeenCalledTimes(2);
  });

  it("saves each change at once, together with the settings not changed", async () => {
    let stored: SettingsDto = { ...defaults, intelChannels: ["Existing Intel"] };
    const settings = fakeSettings({ kind: "ok", value: stored }, (_id, next) => {
      stored = next;
      return Promise.resolve({ kind: "ok", value: next });
    });
    settings.get.mockImplementation(() => Promise.resolve({ kind: "ok", value: stored }));
    show(settings);
    expect(await screen.findByText("Existing Intel")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Changes are saved at once.");

    // Help texts are linked to the selects via aria-describedby (also in a hidden category).
    const watchRange = screen.getByLabelText<HTMLSelectElement>("Watch range");
    const watchRangeHelp = screen.getByText("Jumps from a route to watch for threats.");
    expect(watchRange.getAttribute("aria-describedby")).toBe(watchRangeHelp.id);

    fireEvent.change(screen.getByLabelText("Add an intel channel"), {
      target: { value: "Delve Intel" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Existing Intel" }));
    fireEvent.change(watchRange, { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Report duration"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Alert distance"), { target: { value: "3" } });
    fireEvent.click(screen.getByLabelText("Play alert sounds"));
    const theme = screen.getByLabelText<HTMLSelectElement>("Theme");
    expect([...theme.options].map(({ text }) => text)).toEqual(["Dark", "Light"]);
    fireEvent.change(theme, { target: { value: "light" } });
    // Shown before the saves are through.
    expect(watchRange.value).toBe("6");
    expect(theme.value).toBe("light");

    await waitFor(() => {
      expect(stored).toEqual({
        intelChannels: ["Delve Intel"],
        watchRange: 6,
        reportMinutes: 30,
        alertJumps: 3,
        alertSound: false,
        theme: "light",
        locale: "en",
      });
    });
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Saved.");
    });
  });

  it("goes back and says so when a change cannot be saved", async () => {
    show(
      fakeSettings({ kind: "ok", value: defaults }, () =>
        Promise.resolve({ kind: "error", code: "internal" }),
      ),
    );
    const range = await screen.findByLabelText<HTMLSelectElement>("Watch range");

    fireEvent.change(range, { target: { value: "6" } });

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not save the change. Try again.",
    );
    expect(range.value).toBe("2");
  });
});
