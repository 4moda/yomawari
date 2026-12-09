import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { UniverseFile } from "@yomawari/shared/universe";
import type { ActivityApi } from "../../application/activity-api.port";
import type { AuthApi } from "../../application/auth-api.port";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import type { JumpBridgesApi } from "../../application/jump-bridges-api.port";
import type { LocalApi } from "../../application/local-api.port";
import type { MapApi } from "../../application/map-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import type { ThreatApi } from "../../application/threat-api.port";
import type { UniverseSource } from "../../application/universe-source.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { DiplomacyApiProvider } from "../providers/diplomacy-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { JumpBridgesApiProvider } from "../providers/jump-bridges-api.provider";
import { LocalApiProvider } from "../providers/local-api.provider";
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
  sovereignty: () => Promise.resolve({ kind: "ok", value: { systems: [], personalized: false } }),
};
const activity: ActivityApi = {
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
const universe: UniverseSource = {
  load: () => Promise.resolve({ sde: { buildNumber: 3772124 } } as unknown as UniverseFile),
};

function show() {
  render(<SitePage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <AuthApiProvider api={auth}>
          <SettingsApiProvider api={settings}>
            <JumpBridgesApiProvider api={jumpBridges}>
              <DiplomacyApiProvider api={diplomacy}>
                <ActivityApiProvider api={activity}>
                  <ThreatApiProvider api={threat}>
                    <LocalApiProvider api={local}>
                      <MapApiProvider api={api}>
                        <UniverseSourceProvider source={universe}>
                          {children}
                        </UniverseSourceProvider>
                      </MapApiProvider>
                    </LocalApiProvider>
                  </ThreatApiProvider>
                </ActivityApiProvider>
              </DiplomacyApiProvider>
            </JumpBridgesApiProvider>
          </SettingsApiProvider>
        </AuthApiProvider>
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

describe("SitePage", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("shows the map page without a hash", () => {
    show();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("yomawari");
    expect(document.title).toBe("yomawari");
  });

  it("opens the about page at #/about, with its title focused, and goes back to the map", () => {
    show();
    // The same element when the map page comes back: it was kept, not drawn again.
    const search = screen.getByLabelText<HTMLInputElement>("Find a system");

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

  it("opens the settings page at #/settings, with its title focused, and goes back to the map", () => {
    show();
    const search = screen.getByLabelText<HTMLInputElement>("Find a system");

    goTo("#/settings");
    const title = screen.getByRole("heading", { level: 1 });
    expect(title.textContent).toBe("Settings");
    expect(document.activeElement).toBe(title);
    expect(document.title).toBe("Settings – yomawari");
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

  it("opens straight on the about page when the address has #/about", () => {
    window.history.replaceState(null, "", "/#/about");
    show();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("About and licences");
    // Nothing moved the focus: the page was not changed, only loaded.
    expect(document.activeElement).toBe(document.body);
  });

  it("opens straight on the settings page when the address has #/settings", () => {
    window.history.replaceState(null, "", "/#/settings");
    show();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Settings");
    expect(document.title).toBe("Settings – yomawari");
    expect(document.activeElement).toBe(document.body);
  });

  it("opens the local page at #/local, with its title focused, and goes back to the map", () => {
    show();
    const search = screen.getByLabelText<HTMLInputElement>("Find a system");

    goTo("#/local");
    const title = screen.getByRole("heading", { level: 1 });
    expect(title.textContent).toBe("Local");
    expect(document.activeElement).toBe(title);
    expect(document.title).toBe("Local – yomawari");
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

  it("opens straight on the local page when the address has #/local", () => {
    window.history.replaceState(null, "", "/#/local");
    show();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Local");
    expect(document.title).toBe("Local – yomawari");
    expect(document.activeElement).toBe(document.body);
  });
});
