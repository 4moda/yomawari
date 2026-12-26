import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecentKillsResponse } from "@yomawari/shared/activity";
import type { AuthMeResponse } from "@yomawari/shared/auth";
import type { UniverseFile } from "@yomawari/shared/universe";
import type { ActivityApi } from "../../application/activity-api.port";
import type { AuthApi } from "../../application/auth-api.port";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";
import type { GameClientApi } from "../../application/game-client-api.port";
import type { IntelApi } from "../../application/intel-api.port";
import type { JumpBridgesApi } from "../../application/jump-bridges-api.port";
import type { LocationApi } from "../../application/location-api.port";
import type { SettingsApi } from "../../application/settings-api.port";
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
import { SettingsApiProvider } from "../providers/settings-api.provider";
import { UniverseSourceProvider } from "../providers/universe-source.provider";
import { useLoginFailed } from "../hooks/use-login-failed.hook";
import { AppPage } from "./app.page";
import type { Analytics } from "../../application/analytics.port";
import { AnalyticsProvider } from "../providers/analytics.provider";

const jita = {
  id: 30000142,
  name: "Jita",
  securityStatus: 0.945913,
  securityBand: "high",
} as const;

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
        {
          id: 31000005,
          name: "Thera",
          securityStatus: -1,
          securityBand: "wormhole",
          universeMap: null,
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
function fakeAuth(...answers: AuthMeResponse[]) {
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
          formatVersion: 1,
          systemActivities: [
            {
              systemId: 30000142,
              shipJumps: 250,
              shipKills: 0,
              podKills: 0,
              npcKills: 0,
            },
            {
              systemId: 30000144,
              shipJumps: 40,
              shipKills: 4,
              podKills: 1,
              npcKills: 0,
            },
          ],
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
    theme: "dark",
  } as const;
  return {
    get: () => Promise.resolve({ kind: "ok", value }),
    update: () => Promise.resolve({ kind: "ok", value }),
  };
}

// No command is picked here.
const noGame: GameClientApi = {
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
  reports: () =>
    Promise.resolve({
      kind: "ok",
      value: { reports: [], personalized: true, observedAt: "2026-12-09T09:00:00.000Z" },
    }),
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

function TestAppPage() {
  const auth = useAuth();
  const loginFailed = useLoginFailed();
  return <AppPage auth={auth} loginFailed={loginFailed} pasteEnabled={false} />;
}

function show(
  source: UniverseSource = universe,
  auth: AuthApi = fakeAuth(),
  jumpBridges: JumpBridgesApi = fakeJumpBridges(),
  diplomacy: DiplomacyApi = fakeDiplomacy(),
  activity: ActivityApi = fakeActivity(),
  location: LocationApi = fakeLocation(),
  game: GameClientApi = noGame,
) {
  render(<TestAppPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <AnalyticsProvider analytics={analytics}>
          <GameClientApiProvider api={game}>
            <AuthApiProvider api={auth}>
              <SettingsApiProvider api={fakeSettings()}>
                <JumpBridgesApiProvider api={jumpBridges}>
                  <DiplomacyApiProvider api={diplomacy}>
                    <ActivityApiProvider api={activity}>
                      <LocationApiProvider api={location}>
                        <UniverseSourceProvider source={source}>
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

async function logOut() {
  fireEvent.click(await screen.findByLabelText("Characters: Some Pilot"));
  fireEvent.click(await screen.findByRole("button", { name: "Log out" }));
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
    show(universeWithJita);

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
    show(universeWithJita, fakeAuth(), bridges);
    const map = await screen.findByRole("img", { name: "Universe map" });

    expect(map.querySelectorAll("path")).toHaveLength(4);
    expect(bridges.get).not.toHaveBeenCalled();
  });

  it("draws the jump bridges of a logged-in pilot as a path below the dots", async () => {
    const bridges = fakeJumpBridges(true);
    show(universeWithJita, fakeAuth(pilot), bridges);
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
      universeWithJita,
      fakeAuth(),
      fakeJumpBridges(),
      fakeDiplomacy(),
      fakeActivity(),
      location,
    );
    await screen.findByRole("img", { name: "Universe map" });

    expect(location.current).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Follow my location" })).toBeNull();
  });

  it("watches everyone in the game, whoever the map follows", async () => {
    const added = (characterId: number, characterName: string, loginRequired = false) => ({
      characterId,
      characterName,
      scopes: [],
      loginRequired,
    });
    const linkedCharacters = [added(2, "Scout"), added(3, "Resting"), added(4, "Logged Out", true)];
    const systems = new Map([
      [91000001, 30000144],
      [2, 30000142],
      [3, 30000142],
    ]);
    const location = {
      current: vi.fn<LocationApi["current"]>((id) =>
        Promise.resolve({ kind: "ok", value: { systemId: systems.get(id) ?? 0 } }),
      ),
    };
    const bridges = {
      get: vi.fn<JumpBridgesApi["get"]>((id) =>
        Promise.resolve({
          kind: "ok",
          value: {
            bridges: id === 2 ? [{ from: 30000142, to: 30000144, kind: "jumpBridge" }] : [],
          },
        }),
      ),
    };
    show(
      universeWithJita,
      fakeAuth({ ...pilot, linkedCharacters }),
      bridges,
      fakeDiplomacy(),
      fakeActivity(),
      location,
      {
        ...noGame,
        online: (id) => Promise.resolve({ kind: "ok", value: { online: id !== 3 } }),
      },
    );

    expect(await screen.findByText("Scout is in Jita.")).toBeTruthy();
    expect(screen.getByText("Some Pilot is in Perimeter.")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByTestId("pilot-marker")).toHaveLength(2);
    });
    expect(location.current.mock.calls.map(([id]) => id)).not.toContain(4);
    expect(
      screen.getByText(
        "Ansiblex Jita – Perimeter. Usable by Scout. " +
          "Not by Some Pilot and Resting. Not checked for Logged Out.",
        { selector: "li" },
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Following Some Pilot" }));
    expect(screen.getByRole("button", { name: /^Resting/ }).textContent).toContain("offline");
    fireEvent.click(screen.getByRole("button", { name: "Scout" }));
    expect(screen.getByRole("button", { name: "Following Scout" })).toBeTruthy();
    expect(localStorage.getItem("yomawari.follow-player")).toBe("2");
    expect(screen.getAllByTestId("pilot-marker")).toHaveLength(2);

    const whose = screen.getByRole<HTMLSelectElement>("combobox", { name: "Character" });
    expect(whose.value).toBe("");
    // No jumps from who is not in the game.
    fireEvent.change(whose, { target: { value: "3" } });
    expect(screen.getByText("Jumps need your character's location.")).toBeTruthy();
    expect(screen.getAllByTestId("pilot-marker")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Following Scout" })).toBeTruthy();
  });

  it("marks a logged-in pilot's system and follows it, until switched off", async () => {
    show(
      universeWithJita,
      fakeAuth(pilot),
      fakeJumpBridges(),
      fakeDiplomacy(),
      fakeActivity(),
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
    show(universeWithJita, fakeAuth(pilot), fakeJumpBridges(), fakeDiplomacy(), activity, location);
    fireEvent.click(
      await screen.findByLabelText("Characters: Some Pilot. Log in again to show your location"),
    );
    const link = await screen.findByRole("link", { name: "Log in again to show your location" });
    expect(screen.getByRole("banner").contains(link)).toBe(true);
    expect(link.getAttribute("href")).toBe("/api/auth/login");
    expect(screen.queryByRole("button", { name: "Refresh location" })).toBeNull();

    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    const subscriptions = activity.subscribeKillReports.mock.calls.length;
    // The background timer of these specs is due at once, so a poll left on it would show.
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(activity.subscribeKillReports).toHaveBeenCalledTimes(subscriptions);
    expect(activity.recentKills).not.toHaveBeenCalled();
    hidden.mockRestore();
  });

  it("leaves the selected system alone while following: at first, on a move and when switched on", async () => {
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
      universeWithJita,
      fakeAuth(pilot),
      fakeJumpBridges(),
      fakeDiplomacy(),
      fakeActivity(),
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
    expect(screen.queryByRole("region", { name: "Selected system" })).toBeNull();
    expect(screen.queryByTestId("selected-ring")?.querySelector("circle") ?? null).toBeNull();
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

    await moveTo(30000142, "Jita");
    await moveTo(30000144, "Perimeter");
    expect(dock().textContent).toContain("Jita");

    const toggle = screen.getByRole("button", { name: "Follow my location" });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(dock().textContent).toContain("Jita");
    localStorage.clear();
  });

  it("searches only from 2 characters, without spaces around them", async () => {
    show(universeWithJita);
    await screen.findByRole("img", { name: "Universe map" });
    const box = await searchBox();

    fireEvent.change(box, { target: { value: " j " } });
    expect(screen.queryByRole("button", { name: /^Jita/ })).toBeNull();
    fireEvent.change(box, { target: { value: " ji  " } });
    expect(screen.getByRole("button", { name: /^Jita/ })).toBeDefined();
  });

  it("rings a clicked system without moving the zoom", async () => {
    show(universeWithJita);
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
    show(universeWithJita);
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
    show(universeWithJita);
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
    show(universeWithJita);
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
    show(universeWithJita);
    await screen.findByRole("img", { name: "Universe map" });

    fireEvent.change(await searchBox(), { target: { value: "thera" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Thera/ }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(within(screen.getByRole("banner")).queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("guides a new user below the settings icon, until closed", async () => {
    show(universeWithJita, fakeAuth(pilot));

    const title = await screen.findByRole("heading", { name: "Set up intel reports" });
    expect(screen.getByRole("banner").contains(title)).toBe(true);
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("heading", { name: "Set up intel reports" })).toBeNull();
  });

  it("keeps to the title and the account in the header, and refreshes the location from the map", async () => {
    localStorage.setItem("yomawari.guide", "closed");
    const location = fakeLocation(true);
    show(
      universeWithJita,
      fakeAuth(pilot),
      fakeJumpBridges(),
      fakeDiplomacy(),
      fakeActivity(),
      location,
    );
    await screen.findByText("Some Pilot is in Perimeter.");
    const refresh = screen.getByRole("button", { name: "Refresh location" });
    const banner = screen.getByRole("banner");

    expect(banner.contains(refresh)).toBe(false);
    expect(banner.textContent).not.toMatch(/location|about|intel logs|read/i);
    expect(location.current).toHaveBeenCalledTimes(1);
    fireEvent.click(refresh);
    await waitFor(() => {
      expect(location.current).toHaveBeenCalledTimes(2);
    });
  });

  it("has no location refresh while logged out", async () => {
    show(universeWithJita);
    await screen.findByRole("img", { name: "Universe map" });

    expect(screen.queryByRole("button", { name: "Refresh location" })).toBeNull();
  });

  it("has only the feed in the panel, and no dock at first", async () => {
    show(universeWithJita);
    const panel = screen.getByRole("complementary", { name: "Information" });
    await screen.findByRole("img", { name: "Universe map" });

    expect(screen.queryByRole("region", { name: "Local" })).toBeNull();
    expect(panel.contains(screen.getByRole("region", { name: "Recent reports" }))).toBe(true);
    expect(screen.queryByRole("region", { name: "Selected system" })).toBeNull();
  });

  it("opens the dock below the map for a clicked or found system, and closes it", async () => {
    show(universeWithJita);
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
    show(universeWithJita, fakeAuth(), fakeJumpBridges(), diplomacy);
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
    show(universeWithJita, fakeAuth(), fakeJumpBridges(), diplomacy);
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
        checkedAt: Date.parse(observedAt),
        incomplete: false,
        blockedUntil: null,
        liveKillIds: [],
        read: () => answer,
      });
      return () => undefined;
    });
    show(universeWithJita, fakeAuth(pilot), fakeJumpBridges(), fakeDiplomacy(), activity);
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
    expect(count).toHaveBeenCalledExactlyOnceWith("open_feed_window");
    frame.remove();
    vi.restoreAllMocks();
  });

  it("puts the login link in the header when logged out", async () => {
    show();

    const link = await screen.findByRole("link", { name: "Log in with EVE Online" });
    expect(screen.getByRole("banner").contains(link)).toBe(true);
  });

  it("shows the logged-in character and logs out", async () => {
    const auth = fakeAuth(pilot);
    show(universe, auth);

    await logOut();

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
      show();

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
      show(universeWithJita);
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
    show(universe, auth);

    await logOut();

    expect(await screen.findByText("Could not log out. Try again.")).toBeTruthy();
    expect(screen.getByText("Some Pilot")).toBeTruthy();
    expect(auth.me).toHaveBeenCalledTimes(1);
  });

  it("loads sovereignty only once the dock is open, and always colours the dots by security", async () => {
    const diplomacy = fakeDiplomacy();
    show(universeWithJita, fakeAuth(pilot), fakeJumpBridges(), diplomacy);
    const map = await screen.findByRole("img", { name: "Universe map" });
    await screen.findByLabelText("Characters: Some Pilot");
    expect(diplomacy.sovereignty).not.toHaveBeenCalled();

    fireEvent.change(await searchBox(), { target: { value: "jita" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));

    const dock = await screen.findByRole("region", { name: "Selected system" });
    expect(await within(dock).findByText("Sovereignty: friendly")).toBeTruthy();
    expect(diplomacy.sovereignty).toHaveBeenCalledTimes(1);
    expect(map.querySelector("[class*=high]")?.getAttribute("d")).toBe("M100 200h0M120 200h0");
  });

  it("asks who holds the system again after logging out", async () => {
    const diplomacy = fakeDiplomacy();
    show(universeWithJita, fakeAuth(pilot), fakeJumpBridges(), diplomacy);
    await screen.findByRole("img", { name: "Universe map" });
    await screen.findByLabelText("Characters: Some Pilot");
    fireEvent.change(await searchBox(), { target: { value: "jita" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));
    const dock = await screen.findByRole("region", { name: "Selected system" });
    await within(dock).findByText("Sovereignty: friendly");

    diplomacy.sovereignty.mockResolvedValue({
      kind: "ok",
      value: { systems: [{ systemId: 30000142, relation: "neutral" }], personalized: false },
    });
    await logOut();

    expect(await screen.findByText("Sovereignty: claimed")).toBeTruthy();
    expect(screen.queryByText("Sovereignty: friendly")).toBeNull();
  });
});
