import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UniverseFile } from "@yomawari/shared/universe";
import type { ActivityApi } from "../../application/activity-api.port";
import type { AuthApi } from "../../application/auth-api.port";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import type { IntelApi } from "../../application/intel-api.port";
import type { JumpBridgesApi } from "../../application/jump-bridges-api.port";
import type { LocalApi } from "../../application/local-api.port";
import type { LocationApi } from "../../application/location-api.port";
import type { MapApi } from "../../application/map-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import type { ThreatApi } from "../../application/threat-api.port";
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
import { LocalApiProvider } from "../providers/local-api.provider";
import { LocationApiProvider } from "../providers/location-api.provider";
import { MapApiProvider } from "../providers/map-api.provider";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { ThreatApiProvider } from "../providers/threat-api.provider";
import { UniverseSourceProvider } from "../providers/universe-source.provider";
import { SitePage } from "./site.page";

const api: MapApi = {
  searchSystems: () => Promise.resolve({ kind: "ok", value: { systems: [] } }),
};
const auth: AuthApi = {
  me: () => Promise.resolve({ kind: "ok", value: { character: null, loginAvailable: false } }),
  logout: () => Promise.resolve({ kind: "ok", value: { character: null, loginAvailable: false } }),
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
  recentKills: () => Promise.resolve({ kind: "error", code: "unavailable" }),
  systemKills: () => Promise.resolve({ kind: "error", code: "unavailable" }),
  systems: () =>
    Promise.resolve({ kind: "ok", value: { systems: [], observedAt: "2026-12-09T09:00:00.000Z" } }),
};
const local: LocalApi = {
  analyze: () =>
    Promise.resolve({
      kind: "ok",
      value: {
        verdict: "safe",
        reasons: [],
        pilots: [],
        gangs: [],
        personalized: false,
        analyzedAt: "2026-12-09T09:15:00.000Z",
      },
    }),
};
const threat: ThreatApi = {
  gangs: () =>
    Promise.resolve({ kind: "ok", value: { gangs: [], observedAt: "2026-12-09T09:35:00.000Z" } }),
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
  },
};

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

const intel: IntelApi = {
  reports: () => Promise.resolve({ kind: "error", code: "unauthorized" }),
};

function show() {
  render(<SitePage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <GameClientApiProvider api={noGame}>
          <AuthApiProvider api={auth}>
            <SettingsApiProvider api={settings}>
              <JumpBridgesApiProvider api={jumpBridges}>
                <DiplomacyApiProvider api={diplomacy}>
                  <ActivityApiProvider api={activity}>
                    <ThreatApiProvider api={threat}>
                      <LocalApiProvider api={local}>
                        <LocationApiProvider api={location}>
                          <MapApiProvider api={api}>
                            <UniverseSourceProvider source={universe}>
                              <IntelApiProvider api={intel}>
                                <IntelLogsProvider {...noLogs}>
                                  <AlertsProvider {...noAlerts}>{children}</AlertsProvider>
                                </IntelLogsProvider>
                              </IntelApiProvider>
                            </UniverseSourceProvider>
                          </MapApiProvider>
                        </LocationApiProvider>
                      </LocalApiProvider>
                    </ThreatApiProvider>
                  </ActivityApiProvider>
                </DiplomacyApiProvider>
              </JumpBridgesApiProvider>
            </SettingsApiProvider>
          </AuthApiProvider>
        </GameClientApiProvider>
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
  });

  it("shows the map page without a hash", () => {
    show();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("yomawari");
    expect(document.title).toBe("yomawari");
  });

  it("opens the about page at #/about, with its title focused, and goes back to the map", async () => {
    show();
    // The same element when the map page comes back: it was kept, not drawn again.
    const search = await searchBox();

    goTo("#/about");
    const title = screen.getByRole("heading", { level: 1 });
    expect(title.textContent).toBe("About and licences");
    expect(document.activeElement).toBe(title);
    expect(document.title).toBe("About and licences – yomawari");
    // The map page is hidden, not unmounted.
    expect(search.isConnected).toBe(true);
    expect(search.closest("[hidden]")).not.toBeNull();

    goTo("#/");
    const mapTitle = screen.getByRole("heading", { level: 1 });
    expect(mapTitle.textContent).toBe("yomawari");
    expect(document.activeElement).toBe(mapTitle);
    expect(document.title).toBe("yomawari");
    expect(screen.getByLabelText<HTMLInputElement>("Find a system")).toBe(search);
    expect(search.closest("[hidden]")).toBeNull();
  });

  it("goes between Intel and Capsuleers by the menu's addresses, keeping both", async () => {
    show();
    const search = await searchBox();
    const current = () => screen.getByRole("link", { current: "page" }).textContent;
    expect(current()).toBe("Intel");
    expect(screen.queryByRole("heading", { name: "Local" })).toBeNull();

    goTo("#/capsuleers");
    expect(current()).toBe("Capsuleers");
    expect(document.title).toBe("Capsuleers – yomawari");
    expect(screen.getByRole("heading", { name: "Local" })).toBeTruthy();
    // The search is one of the map's buttons, so it is hidden with Intel.
    expect(search.closest("[hidden]")).not.toBeNull();

    // The settings lie over the page they were opened from.
    goTo("#/settings");
    expect(screen.getByRole("heading", { name: "Local", hidden: true })).toBeTruthy();
    expect(current()).toBe("Capsuleers");

    goTo("#/");
    expect(current()).toBe("Intel");
    expect(screen.getByLabelText<HTMLInputElement>("Find a system")).toBe(search);
  });

  it("switches to Capsuleers on a paste anywhere but into a field", async () => {
    show();

    fireEvent.paste(await searchBox(), {
      clipboardData: { getData: () => "Jita" },
    });
    expect(window.location.hash).toBe("");

    fireEvent.paste(document.body, { clipboardData: { getData: () => "Pilot Alpha" } });
    expect(window.location.hash).toBe("#/capsuleers");
    expect(await screen.findByText("Safe")).toBeTruthy();
  });

  it("opens the settings as a dialog over the map at #/settings", async () => {
    show();
    const search = await searchBox();

    goTo("#/settings");
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(document.title).toBe("Settings – yomawari");
    // The map stays on the page, not hidden.
    expect(search.isConnected).toBe(true);
    expect(search.closest("[hidden]")).toBeNull();

    // As with the browser's back button.
    goTo("#/");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.title).toBe("yomawari");
    expect(screen.getByLabelText<HTMLInputElement>("Find a system")).toBe(search);
  });

  it("goes back in the history when the settings opened over the map are closed", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    show();
    goTo("#/settings");

    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));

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

    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("yomawari");

    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));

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
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));

    expect(back).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(window.location.hash).toBe("#/");
    back.mockRestore();
  });

  it("keeps the Local result over a visit to another page", async () => {
    window.history.replaceState(null, "", "/#/capsuleers");
    vi.stubGlobal("navigator", {
      language: "en",
      clipboard: { readText: () => Promise.resolve("Pilot Alpha") },
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Import Local from clipboard" }));
    const verdict = await screen.findByText("Safe");

    goTo("#/");
    goTo("#/about");
    goTo("#/capsuleers");

    expect(screen.getByText("Safe")).toBe(verdict);
  });
});
