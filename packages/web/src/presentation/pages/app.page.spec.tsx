import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecentKillsResponse } from "@yomawari/shared/activity";
import type { UniverseFile } from "@yomawari/shared/universe";
import type { ActivityApi } from "../../application/activity-api.port";
import type { AuthApi } from "../../application/auth-api.port";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import type { IntelApi } from "../../application/intel-api.port";
import type { JumpBridgesApi } from "../../application/jump-bridges-api.port";
import type { LocationApi } from "../../application/location-api.port";
import type { MapApi } from "../../application/map-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
import type { ThreatApi } from "../../application/threat-api.port";
import type { UniverseSource } from "../../application/universe-source.port";
import { ActivityApiProvider } from "../providers/activity-api.provider";
import { AlertsProvider } from "../providers/alerts.provider";
import { AuthApiProvider, useAuth } from "../providers/auth-api.provider";
import { DiplomacyApiProvider } from "../providers/diplomacy-api.provider";
import { GameClientApiProvider } from "../providers/game-client-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { IntelApiProvider } from "../providers/intel-api.provider";
import { IntelLogsProvider } from "../providers/intel-logs.provider";
import { JumpBridgesApiProvider } from "../providers/jump-bridges-api.provider";
import { LocationApiProvider } from "../providers/location-api.provider";
import { MapApiProvider } from "../providers/map-api.provider";
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { ThreatApiProvider } from "../providers/threat-api.provider";
import { UniverseSourceProvider } from "../providers/universe-source.provider";
import { useLoginFailed } from "../hooks/use-login-failed.hook";
import { AppPage } from "./app.page";

const jita = {
  id: 30000142,
  name: "Jita",
  securityStatus: 0.945913,
  securityBand: "high",
} as const;

function fakeApi() {
  return {
    searchSystems: vi.fn<MapApi["searchSystems"]>(() =>
      Promise.resolve({ kind: "ok", value: { systemMatches: [jita] } }),
    ),
  };
}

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

/** Jita and Perimeter on the universe map, 20 box units apart. */
const universeWithJita: UniverseSource = {
  load: () =>
    Promise.resolve({
      sde: { buildNumber: 3772124 },
      universeMapBox: { width: 1000, height: 1000 },
      regions: [{ id: 10000002, name: "The Forge" }],
      constellations: [{ id: 20000020, name: "Kimotoro", regionId: 10000002 }],
      systems: [
        { ...jita, regionId: 10000002, constellationId: 20000020, universeMap: { x: 100, y: 200 } },
        {
          ...jita,
          id: 30000144,
          name: "Perimeter",
          regionId: 10000002,
          constellationId: 20000020,
          universeMap: { x: 120, y: 200 },
        },
      ],
      stargates: [{ from: 30000142, to: 30000144 }],
    } as unknown as UniverseFile),
};

const loggedOut = { loginAvailable: true, session: null };
const pilot = {
  loginAvailable: true,
  session: {
    characterId: 91000001,
    characterName: "Some Pilot",
    scopes: [],
    createdAt: "2026-12-08T12:00:00.000Z",
    expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  },
};

/** Logged out by default; `me` gives the answers in turn (the last one again after that). */
function fakeAuth(...answers: (typeof loggedOut | typeof pilot)[]) {
  let call = 0;
  return {
    me: vi.fn<AuthApi["me"]>(() => {
      const value = answers[Math.min(call++, answers.length - 1)] ?? loggedOut;
      return Promise.resolve({ kind: "ok", value });
    }),
    logout: vi.fn<AuthApi["logout"]>(() => Promise.resolve({ kind: "ok", value: undefined })),
  };
}

/** One jump bridge between Jita and Perimeter when `registered`, else a 401 like a user without a session. */
function fakeJumpBridges(registered = false) {
  return {
    get: vi.fn<JumpBridgesApi["get"]>(() =>
      Promise.resolve(
        registered
          ? {
              kind: "ok",
              value: { bridges: [{ from: 30000142, to: 30000144, kind: "jumpBridge" }] },
            }
          : { kind: "error", code: "unauthorized" },
      ),
    ),
  };
}

function fakeDiplomacy() {
  return {
    holder: vi.fn<DiplomacyApi["holder"]>(() =>
      Promise.resolve({ kind: "ok", value: { holder: null } }),
    ),
    sovereignty: vi.fn<DiplomacyApi["sovereignty"]>(() =>
      Promise.resolve({
        kind: "ok",
        value: {
          systems: [
            { systemId: 30000142, relation: "friendly" },
            { systemId: 30000144, relation: "hostile" },
          ],
          personalized: true,
        },
      }),
    ),
  };
}

function fakeActivity() {
  return {
    subscribeKillReports: vi.fn<ActivityApi["subscribeKillReports"]>(() => () => undefined),
    recentKills: vi.fn<ActivityApi["recentKills"]>(() =>
      Promise.resolve({ kind: "error", code: "unavailable" }),
    ),
    systemKills: vi.fn<ActivityApi["systemKills"]>((systemId) =>
      Promise.resolve({
        kind: "ok",
        value: {
          systemId,
          kills: [],
          missing: null,
          personalized: true,
          observedAt: "2026-12-09T09:00:00.000Z",
        },
      }),
    ),
    systems: vi.fn<ActivityApi["systems"]>(() =>
      Promise.resolve({
        kind: "ok",
        value: {
          systemActivities: [
            {
              systemId: 30000142,
              shipJumps: 250,
              shipKills: 0,
              podKills: 0,
              npcKills: 0,
              observedAt: "2026-12-09T09:00:00.000Z",
            },
            {
              systemId: 30000144,
              shipJumps: 40,
              shipKills: 4,
              podKills: 1,
              npcKills: 0,
              observedAt: "2026-12-09T09:00:00.000Z",
            },
          ],
        },
      }),
    ),
  };
}

function fakeThreat() {
  return {
    gangs: vi.fn<ThreatApi["gangs"]>(() =>
      Promise.resolve({
        kind: "ok",
        value: {
          gangs: [
            {
              id: "gang-1",
              memberCount: 5,
              memberIds: [1, 2, 3, 4, 5],
              lastSystemId: 30000142,
              lastSystemName: "Jita",
              lastSeenAt: "2026-12-09T09:30:00.000Z",
              lastSource: "killmail",
              capabilities: ["interdictor"],
              confidence: 0.9,
              sightings: [],
            },
          ],
          observedAt: "2026-12-09T09:35:00.000Z",
        },
      }),
    ),
  };
}

/** In Perimeter when `located`, else no answer to show (so no marker on the other specs' maps). */
function fakeLocation(located = false) {
  return {
    current: vi.fn<LocationApi["current"]>(() =>
      Promise.resolve(
        located
          ? { kind: "ok", value: { systemId: 30000144 } }
          : { kind: "error", code: "unavailable" },
      ),
    ),
  };
}

function fakeSettings(): SettingsApi {
  const value = {
    intelChannels: [],
    watchRange: 2,
    locale: "en",
    reportMinutes: 10,
    alertJumps: 5,
    alertSound: true,
  } as const;
  return {
    get: () => Promise.resolve({ kind: "ok", value }),
    update: () => Promise.resolve({ kind: "ok", value }),
  };
}

// No command is picked here.
const noGame = {
  online: () => Promise.resolve({ kind: "ok" as const, value: { online: null } }),
  setWaypoint: () => Promise.reject(new Error("not used")),
  showInformation: () => Promise.reject(new Error("not used")),
};

// Nothing to hear; the timer behind a hidden page is always due at once.
const noAlerts = {
  timer: {
    start: (tick: () => void) => {
      const id = setTimeout(tick, 0);
      return () => {
        clearTimeout(id);
      };
    },
  },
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
    forget: () => Promise.resolve(),
  },
  api: { post: () => Promise.reject(new Error("not used")) },
  timer: { start: () => () => undefined },
};

const intel: IntelApi = {
  reports: () =>
    Promise.resolve({
      kind: "ok",
      value: { reports: [], personalized: true, observedAt: "2026-12-09T09:00:00.000Z" },
    }),
};

function TestAppPage() {
  const auth = useAuth();
  const loginFailed = useLoginFailed();
  return <AppPage auth={auth} loginFailed={loginFailed} pasteEnabled={false} />;
}

function show(
  api: MapApi,
  source: UniverseSource = universe,
  auth: AuthApi = fakeAuth(),
  jumpBridges: JumpBridgesApi = fakeJumpBridges(),
  diplomacy: DiplomacyApi = fakeDiplomacy(),
  activity: ActivityApi = fakeActivity(),
  threat: ThreatApi = fakeThreat(),
  location: LocationApi = fakeLocation(),
) {
  render(<TestAppPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <GameClientApiProvider api={noGame}>
          <AuthApiProvider api={auth}>
            <SettingsApiProvider api={fakeSettings()}>
              <JumpBridgesApiProvider api={jumpBridges}>
                <DiplomacyApiProvider api={diplomacy}>
                  <ActivityApiProvider api={activity}>
                    <ThreatApiProvider api={threat}>
                      <LocationApiProvider api={location}>
                        <MapApiProvider api={api}>
                          <UniverseSourceProvider source={source}>
                            <IntelApiProvider api={intel}>
                              <IntelLogsProvider {...noLogs}>
                                <AlertsProvider {...noAlerts}>{children}</AlertsProvider>
                              </IntelLogsProvider>
                            </IntelApiProvider>
                          </UniverseSourceProvider>
                        </MapApiProvider>
                      </LocationApiProvider>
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

/** The map starts two zoom steps in; at 1x one box unit is one pixel, as jsdom does not lay out. */
async function mapAtOne() {
  const map = await screen.findByRole("img", { name: "Universe map" });
  for (let i = 0; i < 2; i++) fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
  return map;
}

// The map remembers where it was left.
afterEach(() => {
  localStorage.clear();
});

/** The search box on the map, opened by its button if it is not open yet. */
async function searchBox() {
  const open = await screen.findByRole("button", { name: "Search systems" });
  if (open.getAttribute("aria-expanded") !== "true") fireEvent.click(open);
  return screen.getByLabelText<HTMLInputElement>("Find a system");
}
describe("AppPage", () => {
  it("shows the app title as the heading in the banner and the universe map in the main area", async () => {
    show(fakeApi(), universeWithJita);

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Intel Deck");
    const brand = heading.querySelector("img");
    expect(brand?.getAttribute("src")).toBe(`${import.meta.env.BASE_URL}assets/intel-deck.svg`);
    expect(brand?.getAttribute("alt")).toBe("");
    expect(brand?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("banner").contains(heading)).toBe(true);
    const map = await screen.findByRole("img", { name: "Universe map" });
    expect(screen.getByRole("main").contains(map)).toBe(true);
    expect(map.closest("[hidden]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Universe" })).toBeNull();
    expect(screen.queryByLabelText("Jumps")).toBeNull();
  });

  it("asks for no jump bridges and draws none while logged out", async () => {
    const bridges = fakeJumpBridges(true);
    show(fakeApi(), universeWithJita, fakeAuth(), bridges);
    const map = await screen.findByRole("img", { name: "Universe map" });

    expect(map.querySelectorAll("path")).toHaveLength(4);
    expect(bridges.get).not.toHaveBeenCalled();
  });

  it("draws the jump bridges of a logged-in pilot as a path below the dots", async () => {
    const bridges = fakeJumpBridges(true);
    show(fakeApi(), universeWithJita, fakeAuth(pilot), bridges);
    const map = await screen.findByRole("img", { name: "Universe map" });

    await waitFor(() => {
      expect(map.querySelectorAll("path")).toHaveLength(5);
    });
    const paths = [...map.querySelectorAll("path")];
    expect(paths[1]?.getAttribute("class")).toMatch(/jump-bridges/);
    expect(paths[1]?.getAttribute("d")).toMatch(/^M100 200Q110 199\.\d+ 120 200$/);
  });

  it("asks for no location while logged out", async () => {
    const location = fakeLocation(true);
    show(
      fakeApi(),
      universeWithJita,
      fakeAuth(),
      fakeJumpBridges(),
      fakeDiplomacy(),
      fakeActivity(),
      fakeThreat(),
      location,
    );
    await screen.findByRole("img", { name: "Universe map" });

    expect(location.current).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Follow my location" })).toBeNull();
  });

  it("marks a logged-in pilot's system and follows it, until switched off", async () => {
    show(
      fakeApi(),
      universeWithJita,
      fakeAuth(pilot),
      fakeJumpBridges(),
      fakeDiplomacy(),
      fakeActivity(),
      fakeThreat(),
      fakeLocation(true),
    );
    const map = await screen.findByRole("img", { name: "Universe map" });

    const marker = await screen.findByTestId("pilot-marker");
    expect(marker.getAttribute("transform")).toBe("translate(120 200)");
    expect(screen.getByText("Some Pilot is in Perimeter.")).toBeTruthy();
    // Followed: centred on Perimeter at 24x.
    expect(map.querySelector("g")?.getAttribute("transform")).toMatch(/scale\(24\)$/);

    const toggle = screen.getByRole("button", { name: "Follow my location" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(localStorage.getItem("yomawari.follow-player")).toBe("off");
    localStorage.clear();
  });

  it("asks for nothing behind a hidden tab once no alert can come", async () => {
    const location = fakeLocation();
    location.current.mockImplementation(() =>
      Promise.resolve({ kind: "error", code: "forbidden", reason: "scopeMissing" }),
    );
    const activity = fakeActivity();
    show(
      fakeApi(),
      universeWithJita,
      fakeAuth(pilot),
      fakeJumpBridges(),
      fakeDiplomacy(),
      activity,
      fakeThreat(),
      location,
    );
    await screen.findByRole("link", { name: "Log in again" });

    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    const subscriptions = activity.subscribeKillReports.mock.calls.length;
    // The background timer of these specs is due at once, so a poll left on it would show.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(activity.subscribeKillReports).toHaveBeenCalledTimes(subscriptions);
    expect(activity.recentKills).not.toHaveBeenCalled();
    hidden.mockRestore();
  });

  it("selects the character's system while following: first, on a move and when switched on", async () => {
    // The ESI answer changes with systemId, and manual refresh obtains it.
    let systemId = 30000144;
    const location = fakeLocation(true);
    location.current.mockImplementation(() => Promise.resolve({ kind: "ok", value: { systemId } }));
    const moveTo = async (id: number, name: string) => {
      systemId = id;
      fireEvent.click(screen.getByRole("button", { name: "Refresh location" }));
      await screen.findByText(`Some Pilot is in ${name}.`);
    };
    show(
      fakeApi(),
      universeWithJita,
      fakeAuth(pilot),
      fakeJumpBridges(),
      fakeDiplomacy(),
      fakeActivity(),
      fakeThreat(),
      location,
    );
    const map = await screen.findByRole("img", { name: "Universe map" });
    // Jita's dot is at (100, 200) and Perimeter's at (120, 200) in the box.
    const pick = (x: number) => {
      const layer = map.querySelector("g")?.getAttribute("transform") ?? "";
      const [tx = 0, ty = 0, k = 1] = (layer.match(/-?[\d.]+/g) ?? []).map(Number);
      fireEvent.click(map, { clientX: tx + k * x, clientY: ty + k * 200 });
    };

    await screen.findByText("Some Pilot is in Perimeter.");
    // Following selects, but does not open the dock by itself.
    expect(screen.queryByRole("region", { name: "Selected system" })).toBeNull();
    pick(120);
    const first = screen.getByRole("region", { name: "Selected system" });
    expect(first.textContent).toContain("Perimeter");
    expect(first.textContent).toContain("0 jumps from you");

    // Another system can still be picked, and stays while the character does not move.
    pick(100);
    // The dock is a new one for each system.
    const dock = () => screen.getByRole("region", { name: "Selected system" });
    expect(dock().textContent).toContain("Jita");
    await moveTo(30000144, "Perimeter");
    expect(dock().textContent).toContain("Jita");

    // The next move selects the new system.
    await moveTo(30000142, "Jita");
    await moveTo(30000144, "Perimeter");
    expect(dock().textContent).toContain("Perimeter");

    // Not following: nothing is selected by itself. Switching it on selects the current system.
    const toggle = screen.getByRole("button", { name: "Follow my location" });
    fireEvent.click(toggle);
    await moveTo(30000142, "Jita");
    expect(dock().textContent).toContain("Perimeter");
    fireEvent.click(toggle);
    expect(dock().textContent).toContain("Jita");
    localStorage.clear();
  });

  it("searches only from 2 characters, without spaces around them", async () => {
    const api = fakeApi();
    show(api);
    const box = await searchBox();

    fireEvent.change(box, { target: { value: " j " } });
    expect(api.searchSystems).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: " ji  " } });
    expect(api.searchSystems).toHaveBeenCalledWith("ji");
  });

  it("rings a clicked system without moving the zoom", async () => {
    show(fakeApi(), universeWithJita);
    const map = await mapAtOne();
    const layer = () => map.querySelector("g")?.getAttribute("transform");
    expect(map.querySelector("circle")).toBeNull();
    const before = layer();

    // jsdom does not lay out: one box unit is one pixel, so Perimeter's dot is at (120, 200).
    fireEvent.click(map, { clientX: 120, clientY: 200 });

    expect(map.querySelector("circle")?.parentElement?.getAttribute("transform")).toBe(
      "translate(120 200)",
    );
    expect(layer()).toBe(before);
    expect(screen.getByRole("img", { name: "Universe map" })).toBe(map);
  });

  it("selects and centres a system found by the search, and a click then moves the ring", async () => {
    show(fakeApi(), universeWithJita);
    const map = await screen.findByRole("img", { name: "Universe map" });

    fireEvent.change(await searchBox(), { target: { value: "jita" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));

    // At 24x on Jita, ringed; the search box is closed again.
    const transform = "translate(-1900,-4300) scale(24)";
    expect(map.querySelector("g")?.getAttribute("transform")).toBe(transform);
    expect(map.querySelector("circle")?.parentElement?.getAttribute("transform")).toBe(
      "translate(100 200)",
    );
    expect(screen.queryByLabelText("Find a system")).toBeNull();

    // A click on Perimeter's dot, drawn at 24x at (500 + 24 * 20, 500): the ring moves there and
    // the zoom stays.
    fireEvent.click(map, { clientX: 980, clientY: 500 });
    expect(map.querySelector("circle")?.parentElement?.getAttribute("transform")).toBe(
      "translate(120 200)",
    );
    expect(map.querySelector("g")?.getAttribute("transform")).toBe(transform);
  });

  it("says a J-space system is not on the map, clears the ring and closes the message on a click", async () => {
    const thera = {
      id: 31000005,
      name: "Thera",
      securityStatus: -1,
      securityBand: "wormhole",
    } as const;
    const api = fakeApi();
    api.searchSystems.mockResolvedValue({ kind: "ok", value: { systemMatches: [thera] } });
    show(api, universeWithJita);
    const map = await mapAtOne();
    fireEvent.click(map, { clientX: 120, clientY: 200 });
    expect(map.querySelector("circle")).not.toBeNull();

    fireEvent.change(await searchBox(), { target: { value: "thera" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Thera/ }));

    const alert = within(screen.getByRole("banner")).getByRole("alert");
    expect(alert.textContent).toContain("Wormhole space is not on the universe map.");
    expect(screen.getByRole("banner").contains(alert)).toBe(true);
    expect(map.querySelector("circle")).toBeNull();
    expect(screen.getByRole("img", { name: "Universe map" })).toBe(map);
    expect(screen.queryByLabelText("Find a system")).toBeNull();

    // A click on a system selects it, and the message has done its job.
    fireEvent.click(map, { clientX: 100, clientY: 200 });
    expect(within(screen.getByRole("banner")).queryByRole("alert")).toBeNull();
    expect(map.querySelector("circle")).not.toBeNull();
  });

  it("closes the J-space message when a k-space system is found next", async () => {
    const thera = {
      id: 31000005,
      name: "Thera",
      securityStatus: -1,
      securityBand: "wormhole",
    } as const;
    const api = fakeApi();
    api.searchSystems.mockImplementation((text) =>
      Promise.resolve({ kind: "ok", value: { systemMatches: [text === "thera" ? thera : jita] } }),
    );
    show(api, universeWithJita);
    const map = await screen.findByRole("img", { name: "Universe map" });

    fireEvent.change(await searchBox(), { target: { value: "thera" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Thera/ }));
    expect(within(screen.getByRole("banner")).getByRole("alert")).toBeDefined();
    fireEvent.change(await searchBox(), { target: { value: "jita" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));

    expect(within(screen.getByRole("banner")).queryByRole("alert")).toBeNull();
    expect(map.querySelector("circle")).not.toBeNull();
  });

  it("closes the J-space message with the button, the focus on the title", async () => {
    const thera = {
      id: 31000005,
      name: "Thera",
      securityStatus: -1,
      securityBand: "wormhole",
    } as const;
    const api = fakeApi();
    api.searchSystems.mockResolvedValue({ kind: "ok", value: { systemMatches: [thera] } });
    show(api, universeWithJita);
    await screen.findByRole("img", { name: "Universe map" });

    fireEvent.change(await searchBox(), { target: { value: "thera" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Thera/ }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(within(screen.getByRole("banner")).queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("links to the about page (with the CCP notice) from the header", () => {
    show(fakeApi());

    const link = screen.getByRole("link", { name: "About and licences" });
    expect(screen.getByRole("banner").contains(link)).toBe(true);
    expect(link.getAttribute("href")).toBe("#/about");
  });

  it("has only the feed in the panel, and no dock at first", async () => {
    show(fakeApi(), universeWithJita);
    const panel = screen.getByRole("complementary", { name: "Information" });
    await screen.findByRole("img", { name: "Universe map" });

    expect(screen.queryByRole("region", { name: "Local" })).toBeNull();
    expect(panel.contains(screen.getByRole("region", { name: "Recent reports" }))).toBe(true);
    expect(screen.queryByRole("region", { name: "Selected system" })).toBeNull();
  });

  it("opens the dock below the map for a clicked or found system, and closes it", async () => {
    show(fakeApi(), universeWithJita);
    const map = await mapAtOne();
    const panel = screen.getByRole("complementary", { name: "Information" });
    const dock = () => screen.queryByRole("region", { name: "Selected system" });

    fireEvent.click(map, { clientX: 100, clientY: 200 });
    expect(dock()?.textContent).toContain("Jita");
    expect(dock()?.textContent).toContain("0.9");
    expect(dock()?.textContent).toContain("The Forge");
    expect(panel.contains(dock())).toBe(false);
    expect(await screen.findByText("No recent kills.")).toBeTruthy();
    // The same map as before the dock: it keeps its zoom.
    expect(screen.getByRole("img", { name: "Universe map" })).toBe(map);

    fireEvent.click(screen.getByRole("button", { name: "Close the system dock" }));
    expect(dock()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    expect(map.querySelector("circle")).not.toBeNull();

    fireEvent.change(await searchBox(), { target: { value: "Jita" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));
    expect(dock()?.textContent).toContain("Jita");
  });

  it("says who holds the system in the dock", async () => {
    const diplomacy = fakeDiplomacy();
    show(fakeApi(), universeWithJita, fakeAuth(), fakeJumpBridges(), diplomacy);
    const map = await mapAtOne();
    expect(diplomacy.sovereignty).not.toHaveBeenCalled();

    fireEvent.click(map, { clientX: 120, clientY: 200 });

    expect(await screen.findByText("Sovereignty: hostile")).toBeTruthy();
  });

  it("only says that a system is held when friends are not told apart", async () => {
    const diplomacy = fakeDiplomacy();
    diplomacy.sovereignty.mockResolvedValue({
      kind: "ok",
      value: { systems: [{ systemId: 30000142, relation: "neutral" }], personalized: false },
    });
    show(fakeApi(), universeWithJita, fakeAuth(), fakeJumpBridges(), diplomacy);
    const map = await mapAtOne();

    fireEvent.click(map, { clientX: 100, clientY: 200 });

    expect(await screen.findByText("Sovereignty: claimed")).toBeTruthy();
  });

  it("centres and selects the system of a clicked row of the feed, which stays", async () => {
    const activity = fakeActivity();
    const observedAt = "2026-12-09T09:00:00.000Z";
    const nobody = { playerCount: 0, friendlyCount: 0, ships: [], pilots: [] };
    const answer = {
      since: "2026-12-09T08:45:00.000Z",
      truncated: false,
      personalized: true,
      observedAt,
      records: [
        {
          killmailId: 1,
          systemId: 30000142,
          occurredAt: observedAt,
          pod: null,
          victim: { characterId: 2, name: "Some Victim", standing: "neutral" },
          attackers: { playerCount: 0, ships: [], pilots: [] },
        },
      ],
      recordsTruncated: false,
      kills: [
        {
          systemId: 30000142,
          attackers: {
            ...nobody,
            playerCount: 1,
            ships: [
              {
                shipGroupId: 25,
                shipTypeId: 587,
                shipName: "Rifter",
                count: 1,
                friendlyCount: 0,
              },
            ],
            pilots: [
              { characterId: 1, name: "Some Enemy", friendly: false, lastSeenAt: observedAt },
            ],
          },
          losses: nobody,
        },
      ],
    } as unknown as RecentKillsResponse;
    activity.subscribeKillReports.mockImplementation((_session, receive) => {
      receive({
        status: "live",
        offset: Date.now() - Date.parse(observedAt),
        incomplete: false,
        blockedUntil: null,
        liveKillIds: [],
        read: () => answer,
      });
      return () => undefined;
    });
    show(
      fakeApi(),
      universeWithJita,
      fakeAuth(pilot),
      fakeJumpBridges(),
      fakeDiplomacy(),
      activity,
    );
    const map = await screen.findByRole("img", { name: "Universe map" });

    fireEvent.click(await screen.findByRole("button", { name: "Show Jita on the map" }));

    expect(map.querySelector("g")?.getAttribute("transform")).toMatch(/scale\(24\)$/);
    expect(screen.getByRole("region", { name: "Recent reports" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Selected system" }).textContent).toContain("Jita");

    // The feed moves to its own window with its filters; a row there still takes the map along.
    fireEvent.change(screen.getByRole("combobox", { name: "Source" }), {
      target: { value: "killmail" },
    });
    // An iframe's document has a window of its own, which Testing Library needs.
    const frame = document.body.appendChild(document.createElement("iframe"));
    const own = Object.assign(new EventTarget(), {
      document: frame.contentDocument as Document,
      close: vi.fn(),
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
    });
    const popup = vi.spyOn(window, "open").mockReturnValue(own as unknown as Window);
    fireEvent.click(screen.getByRole("button", { name: "Open the feed in its own window" }));
    expect(await screen.findByText("The feed is in its own window.")).toBeTruthy();
    // Asked for now: opening replaced the empty document's body.
    const there = within(own.document.body);
    expect(there.getByRole("region", { name: "Recent reports" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Recent reports" })).toBeNull();
    expect(there.getByRole<HTMLSelectElement>("combobox", { name: "Source" }).value).toBe(
      "killmail",
    );
    expect(there.queryByRole("button", { name: "Open the feed in its own window" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close the system dock" }));
    fireEvent.click(there.getByRole("button", { name: "Show Jita on the map" }));
    expect(screen.getByRole("region", { name: "Selected system" }).textContent).toContain("Jita");

    fireEvent.click(screen.getByRole("button", { name: "Show it here" }));
    expect(own.close).toHaveBeenCalled();
    expect(own.document.body.textContent).toBe("");
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Source" }).value).toBe(
      "killmail",
    );

    popup.mockReturnValue(null);
    fireEvent.click(screen.getByRole("button", { name: "Open the feed in its own window" }));
    expect(await screen.findByText(/did not open the window/)).toBeTruthy();
    frame.remove();
    vi.restoreAllMocks();
  });

  it("puts the login link in the header when logged out", async () => {
    show(fakeApi());

    const link = await screen.findByRole("link", { name: "Log in with EVE Online" });
    expect(screen.getByRole("banner").contains(link)).toBe(true);
  });

  it("shows the logged-in character and logs out", async () => {
    const auth = fakeAuth(pilot);
    show(fakeApi(), universe, auth);

    fireEvent.click(await screen.findByRole("button", { name: "Log out" }));

    expect(await screen.findByRole("link", { name: "Log in with EVE Online" })).toBeTruthy();
    expect(screen.queryByText("Some Pilot")).toBeNull();
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(auth.me).toHaveBeenCalledTimes(1); // the log out's answer is the new state
  });

  describe("after a failed login", () => {
    afterEach(() => {
      window.history.replaceState(null, "", "/");
    });

    it("says so, and hides it when dismissed with the focus on the title", () => {
      window.history.replaceState(null, "", "/?login=failed");
      show(fakeApi());

      expect(window.location.search).toBe("");
      const alert = within(screen.getByRole("banner")).getByRole("alert");
      expect(alert.textContent).toContain("The EVE Online login did not finish.");
      expect(screen.getByRole("banner").contains(alert)).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(within(screen.getByRole("banner")).queryByRole("alert")).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    });

    it("stays when a system is clicked or found", async () => {
      window.history.replaceState(null, "", "/?login=failed");
      show(fakeApi(), universeWithJita);
      const map = await screen.findByRole("img", { name: "Universe map" });

      fireEvent.click(map, { clientX: 120, clientY: 200 });
      fireEvent.change(await searchBox(), { target: { value: "jita" } });
      fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));

      expect(within(screen.getByRole("banner")).getByRole("alert").textContent).toContain(
        "The EVE Online login did not finish.",
      );
    });
  });

  it("keeps the character and says so when the log out fails", async () => {
    const auth = fakeAuth(pilot);
    auth.logout.mockResolvedValue({ kind: "error", code: "internal" });
    show(fakeApi(), universe, auth);

    fireEvent.click(await screen.findByRole("button", { name: "Log out" }));

    expect(await screen.findByText("Could not log out. Try again.")).toBeTruthy();
    expect(screen.getByText("Some Pilot")).toBeTruthy();
    expect(auth.me).toHaveBeenCalledTimes(1);
  });

  it("loads sovereignty only when switching to sovereignty mode and switches back to security", async () => {
    const diplomacy = fakeDiplomacy();
    show(fakeApi(), universeWithJita, fakeAuth(pilot), fakeJumpBridges(), diplomacy);
    const map = await screen.findByRole("img", { name: "Universe map" });

    expect(diplomacy.sovereignty).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Security" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Sovereignty" }));
    await waitFor(() => {
      expect(map.querySelector("[class*=friendly]")?.getAttribute("d")).toBe("M100 200h0");
    });
    expect(map.querySelector("[class*=hostile]")?.getAttribute("d")).toBe("M120 200h0");
    expect(diplomacy.sovereignty).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(map.querySelectorAll("path")).toHaveLength(4);
    expect(map.querySelector("[class*=high]")?.getAttribute("d")).toBe("M100 200h0M120 200h0");
  });

  it("re-fetches sovereignty after logging out while in sovereignty mode", async () => {
    const diplomacy = fakeDiplomacy();
    diplomacy.sovereignty
      .mockResolvedValueOnce({
        kind: "ok",
        value: { systems: [{ systemId: 30000142, relation: "friendly" }], personalized: true },
      })
      .mockResolvedValueOnce({
        kind: "ok",
        value: { systems: [{ systemId: 30000142, relation: "neutral" }], personalized: false },
      });
    show(fakeApi(), universeWithJita, fakeAuth(pilot), fakeJumpBridges(), diplomacy);
    const map = await screen.findByRole("img", { name: "Universe map" });

    // Wait for logged-in character before switching so characterId is settled.
    await screen.findByRole("button", { name: "Log out" });
    fireEvent.click(screen.getByRole("button", { name: "Sovereignty" }));
    await waitFor(() => {
      expect(map.querySelector("[class*=friendly]")?.getAttribute("d")).toBe("M100 200h0");
    });

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => {
      expect(map.querySelector("[class*=neutral]")?.getAttribute("d")).toBe("M100 200h0");
    });
    expect(map.querySelector("[class*=friendly]")?.getAttribute("d")).toBe("");
  });

  it("loads activity only when switching to activity mode and draws activity dot paths", async () => {
    const activity = fakeActivity();
    show(fakeApi(), universeWithJita, fakeAuth(), fakeJumpBridges(), fakeDiplomacy(), activity);
    const map = await screen.findByRole("img", { name: "Universe map" });

    expect(activity.systems).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Activity" }));
    await waitFor(() => {
      expect(map.querySelector("[class*=busy]")?.getAttribute("d")).toBe("M100 200h0");
    });
    expect(map.querySelector("[class*=flashpoint]")?.getAttribute("d")).toBe("M120 200h0");
    expect(activity.systems).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(map.querySelectorAll("path")).toHaveLength(4);
  });

  it("loads threats only when switching to threats mode and draws active gang rings", async () => {
    const threat = fakeThreat();
    show(
      fakeApi(),
      universeWithJita,
      fakeAuth(),
      fakeJumpBridges(),
      fakeDiplomacy(),
      fakeActivity(),
      threat,
    );
    const map = await screen.findByRole("img", { name: "Universe map" });

    expect(threat.gangs).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Threats" }));
    await waitFor(() => {
      expect(map.querySelectorAll("[class*=gang-ring]")).toHaveLength(1);
    });
    expect(threat.gangs).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Security" }));
    expect(map.querySelectorAll("[class*=gang-ring]")).toHaveLength(0);
    expect(map.querySelectorAll("path")).toHaveLength(4);
  });
});
