import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UniverseFile } from "@yomawari/shared/universe";
import type { ActivityApi } from "../../application/activity-api.port";
import type { AuthApi } from "../../application/auth-api.port";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import type { IntelApi } from "../../application/intel-api.port";
import type { JumpBridgesApi } from "../../application/jump-bridges-api.port";
import type { LocationApi } from "../../application/location-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import type { UniverseSource } from "../../application/universe-source.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { AlertsProvider } from "../providers/alerts.provider";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { DiplomacyApiProvider } from "../providers/diplomacy-api.provider";
import { GameClientApiProvider } from "../providers/game-client-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { IntelApiProvider } from "../providers/intel-api.provider";
import { IntelLogsProvider } from "../providers/intel-logs.provider";
import { JumpBridgesApiProvider } from "../providers/jump-bridges-api.provider";
import { LocationApiProvider } from "../providers/location-api.provider";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { UniverseSourceProvider } from "../providers/universe-source.provider";
import { SitePage } from "./site.page";
import type { Analytics } from "../../application/analytics.port";
import { AnalyticsProvider } from "../providers/analytics.provider";

const auth: AuthApi = {
  me: () =>
    Promise.resolve({
      kind: "ok",
      value: {
        loginAvailable: true,
        session: {
          characterId: 90000001,
          characterName: "Test Pilot",
          scopes: [],
          createdAt: "2026-12-15T00:00:00.000Z",
          expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        },
      },
    }),
  logout: () => Promise.resolve({ kind: "ok", value: undefined }),
};
const settings: SettingsApi = {
  get: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
  update: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
};
const jumpBridges: JumpBridgesApi = {
  get: () => Promise.resolve({ kind: "ok", value: { bridges: [] } }),
};
const diplomacy: DiplomacyApi = {
  holder: () => Promise.resolve({ kind: "ok", value: { holder: null } }),
  sovereignty: () => Promise.resolve({ kind: "ok", value: { systems: [], personalized: false } }),
};
const activity: ActivityApi = {
  subscribeKillReports: () => () => undefined,
  recentKills: () => Promise.resolve({ kind: "error", code: "unavailable" }),
  systemKills: () => Promise.resolve({ kind: "error", code: "unavailable" }),
  systems: () => Promise.resolve({ kind: "ok", value: { formatVersion: 1, systemActivities: [] } }),
};

const noGame = {
  online: () => Promise.reject(new Error("not used")),
  setWaypoint: () => Promise.reject(new Error("not used")),
  showInformation: () => Promise.reject(new Error("not used")),
};
const location: LocationApi = {
  current: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
};
const universe: UniverseSource = {
  load: () =>
    Promise.resolve({
      sde: { buildNumber: 3772124 },
      universeMapBox: { width: 1000, height: 1000 },
      regions: [],
      constellations: [],
      systems: [],
      stargates: [],
    } as unknown as UniverseFile),
};

// Nothing to hear, and no timer behind a hidden page.
const noAlerts = {
  timer: { start: () => () => undefined },
  sound: {
    ready: () => true,
    unlock: () => undefined,
    subscribe: () => () => undefined,
    play: () => undefined,
    volume: () => 50,
    setVolume: () => undefined,
    tryOut: () => undefined,
  },
};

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

const intel: IntelApi = {
  reports: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
};

const count = vi.fn();
const analytics: Analytics = {
  choice: () => "allowed",
  choose: () => undefined,
  forget: () => undefined,
  count,
  countProblem: () => undefined,
  configure: () => undefined,
  subscribe: () => () => undefined,
};

function show(authApi: AuthApi = auth) {
  render(<SitePage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <AnalyticsProvider analytics={analytics}>
          <GameClientApiProvider api={noGame}>
            <AuthApiProvider api={authApi}>
              <SettingsApiProvider api={settings}>
                <JumpBridgesApiProvider api={jumpBridges}>
                  <DiplomacyApiProvider api={diplomacy}>
                    <ActivityApiProvider api={activity}>
                      <LocationApiProvider api={location}>
                        <UniverseSourceProvider source={universe}>
                          <IntelApiProvider api={intel}>
                            <IntelLogsProvider {...noLogs}>
                              <AlertsProvider {...noAlerts}>{children}</AlertsProvider>
                            </IntelLogsProvider>
                          </IntelApiProvider>
                        </UniverseSourceProvider>
                      </LocationApiProvider>
                    </ActivityApiProvider>
                  </DiplomacyApiProvider>
                </JumpBridgesApiProvider>
              </SettingsApiProvider>
            </AuthApiProvider>
          </GameClientApiProvider>
        </AnalyticsProvider>
      </I18nProvider>
    ),
  });
}

/** Goes to a hash as a link would (jsdom fires hashchange on its own, but later). */
function goTo(hash: string) {
  act(() => {
    window.history.pushState(null, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

/** The search box on the map, opened by its button if it is not open yet. */
async function searchBox() {
  const open = await screen.findByRole("button", { name: "Search systems" });
  if (open.getAttribute("aria-expanded") !== "true") fireEvent.click(open);
  return screen.getByLabelText<HTMLInputElement>("Find a system");
}
describe("SitePage", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    count.mockClear();
  });

  it("shows the map page without a hash", async () => {
    show();

    expect(await screen.findByRole("button", { name: "Search systems" })).toBeTruthy();
    expect(document.title).toBe("Intel Deck");
  });

  it("asks for the terms in place of the map, starting nothing, and shows the map once accepted", async () => {
    const getSettings = vi.spyOn(settings, "get");
    const subscribe = vi.spyOn(activity, "subscribeKillReports");
    const readLocation = vi.spyOn(location, "current");
    const acceptTerms = vi.fn(() => Promise.resolve({ kind: "ok", value: undefined } as const));
    show({
      ...auth,
      me: async () => {
        const me = await auth.me();
        return me.kind === "ok"
          ? { kind: "ok", value: { ...me.value, acceptedTermsVersion: null } }
          : me;
      },
      acceptTerms,
    });

    const agree = await screen.findByRole("button", { name: "I agree" });
    expect(screen.queryByRole("button", { name: "Search systems" })).toBeNull();
    goTo("#/settings");
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    goTo("#/");
    expect(getSettings).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(readLocation).not.toHaveBeenCalled();

    fireEvent.click(agree);
    await screen.findByRole("button", { name: "Search systems" });
    expect(acceptTerms).toHaveBeenCalledOnce();
    expect(count).toHaveBeenCalledExactlyOnceWith("accept_terms");
    expect(subscribe).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("counts each time the settings are opened", async () => {
    show();
    await screen.findByRole("button", { name: "Search systems" });
    expect(count).not.toHaveBeenCalled();
    goTo("#/settings");
    goTo("#/");
    goTo("#/settings");
    expect(count.mock.calls).toEqual([["open_settings"], ["open_settings"]]);
  });

  it("shows the theme of the settings", async () => {
    vi.spyOn(settings, "get").mockResolvedValue({
      kind: "ok",
      value: {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "light",
      },
    });
    show();

    await waitFor(() => {
      expect(document.documentElement.dataset["theme"]).toBe("light");
    });
    delete document.documentElement.dataset["theme"];
    localStorage.clear();
  });

  it("goes back to the login after the saved data was deleted, and says so", async () => {
    vi.spyOn(settings, "get").mockResolvedValue({
      kind: "ok",
      value: {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      },
    });
    show({ ...auth, deleteSavedData: () => Promise.resolve({ kind: "ok", value: undefined }) });
    await searchBox();
    goTo("#/settings");
    fireEvent.click(await screen.findByRole("button", { name: "General" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete my saved data" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete and log out" }));

    expect(await screen.findByText("Your saved data was deleted.")).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: "Log in with EVE Online" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(window.location.hash).not.toBe("#/settings");
    });
  });

  it("opens the about page at #/about, with its title focused, and goes back to the map", async () => {
    show();
    // The same element when the map page comes back: it was kept, not drawn again.
    const search = await searchBox();

    goTo("#/about");
    const title = screen.getByRole("heading", { level: 1 });
    expect(title.textContent).toBe("About and licences");
    expect(document.activeElement).toBe(title);
    expect(document.title).toBe("About and licences – Intel Deck");
    // The map page is hidden, not unmounted.
    expect(search.isConnected).toBe(true);
    expect(search.closest("[hidden]")).not.toBeNull();

    goTo("#/");
    const mapTitle = screen.getByRole("heading", { level: 1 });
    expect(mapTitle.textContent).toBe("Intel Deck");
    expect(document.activeElement).toBe(mapTitle);
    expect(document.title).toBe("Intel Deck");
    expect(screen.getByLabelText<HTMLInputElement>("Find a system")).toBe(search);
    expect(search.closest("[hidden]")).toBeNull();
  });

  it("opens the settings as a dialog over the map at #/settings", async () => {
    show();
    const search = await searchBox();

    goTo("#/settings");
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(document.title).toBe("Settings – Intel Deck");
    // The map stays on the page, not hidden.
    expect(search.isConnected).toBe(true);
    expect(search.closest("[hidden]")).toBeNull();

    // As with the browser's back button.
    goTo("#/");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.title).toBe("Intel Deck");
    expect(screen.getByLabelText<HTMLInputElement>("Find a system")).toBe(search);
  });

  it("goes back in the history when the settings opened over the map are closed", async () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    show();
    goTo("#/settings");

    fireEvent.click(await screen.findByRole("button", { name: "Close settings" }));

    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });

  it("opens straight on the about page when the address has #/about", () => {
    window.history.replaceState(null, "", "/#/about");
    show();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("About and licences");
    // Nothing moved the focus: the page was not changed, only loaded.
    expect(document.activeElement).toBe(document.body);
  });

  it("opens straight on the dialog at #/settings, and closing it replaces the address", async () => {
    window.history.replaceState(null, "", "/#/settings");
    const length = window.history.length;
    show();

    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Search systems" })).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Close settings" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(window.location.hash).toBe("#/");
    expect(window.history.length).toBe(length);
  });

  it("does not leave the site on close after a direct open, a move to the map and back", async () => {
    window.history.replaceState(null, "", "/#/settings");
    const back = vi.spyOn(window.history, "back");
    show();
    goTo("#/");

    // jsdom goes through its history on its own time.
    window.history.back();
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
    back.mockClear();
    fireEvent.click(await screen.findByRole("button", { name: "Close settings" }));

    expect(back).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(window.location.hash).toBe("#/");
    back.mockRestore();
  });
});
