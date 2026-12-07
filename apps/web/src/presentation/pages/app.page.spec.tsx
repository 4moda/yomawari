import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UniverseFile } from "@yomawari/shared/universe";
import type { AuthApi } from "../../application/auth-api.port";
import type { MapApi } from "../../application/map-api.port";
import type { UniverseSource } from "../../application/universe-source.port";
import { AuthApiProvider } from "../providers/auth-api.provider";
import { I18nProvider } from "../providers/i18n.provider";
import { MapApiProvider } from "../providers/map-api.provider";
import { UniverseSourceProvider } from "../providers/universe-source.provider";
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
      Promise.resolve({ kind: "ok", value: { systems: [jita] } }),
    ),
    neighborhood: vi.fn<MapApi["neighborhood"]>((start) =>
      Promise.resolve({
        kind: "ok",
        value: {
          start,
          box: { width: 1000, height: 1000 },
          systems: [{ ...jita, id: start, distance: 0, point: { x: 500, y: 500 } }],
          connections: [],
          sdeBuildNumber: 1,
        },
      }),
    ),
  };
}

const universe: UniverseSource = {
  load: () =>
    Promise.resolve({
      sde: { buildNumber: 3772124 },
      universeMapBox: { width: 1000, height: 1000 },
      regions: [],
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
      systems: [
        { ...jita, regionId: 10000002, universeMap: { x: 100, y: 200 } },
        {
          ...jita,
          id: 30000144,
          name: "Perimeter",
          regionId: 10000002,
          universeMap: { x: 120, y: 200 },
        },
      ],
      stargates: [{ from: 30000142, to: 30000144 }],
    } as unknown as UniverseFile),
};

const loggedOut = { character: null, loginAvailable: true };
const pilot = { character: { id: 91000001, name: "Some Pilot" }, loginAvailable: true };

/** Logged out by default; `me` gives the answers in turn (the last one again after that). */
function fakeAuth(...answers: (typeof loggedOut | typeof pilot)[]) {
  let call = 0;
  return {
    me: vi.fn<AuthApi["me"]>(() => {
      const value = answers[Math.min(call++, answers.length - 1)] ?? loggedOut;
      return Promise.resolve({ kind: "ok", value });
    }),
    logout: vi.fn<AuthApi["logout"]>(() => Promise.resolve({ kind: "ok", value: loggedOut })),
  };
}

function show(api: MapApi, source: UniverseSource = universe, auth: AuthApi = fakeAuth()) {
  render(<AppPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider>
        <AuthApiProvider api={auth}>
          <MapApiProvider api={api}>
            <UniverseSourceProvider source={source}>{children}</UniverseSourceProvider>
          </MapApiProvider>
        </AuthApiProvider>
      </I18nProvider>
    ),
  });
}

describe("AppPage", () => {
  it("shows the app title as the heading in the banner and a hint in the main area", () => {
    show(fakeApi());

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("yomawari");
    expect(screen.getByRole("banner").contains(heading)).toBe(true);
    // The universe map is in the main area too, but hidden.
    const hint = screen.getByText("Search for a system to see the map around it.");
    expect(screen.getByRole("main").contains(hint)).toBe(true);
    expect(screen.queryByRole("img", { name: "Universe map" })).toBeNull();
  });

  it("searches only from 2 characters, without spaces around them", () => {
    const api = fakeApi();
    show(api);
    const box = screen.getByLabelText("Find a system");

    fireEvent.change(box, { target: { value: " j " } });
    expect(api.searchSystems).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: " ji  " } });
    expect(api.searchSystems).toHaveBeenCalledWith("ji");
  });

  it("loads the neighbourhood of the picked system with the chosen jumps", async () => {
    const api = fakeApi();
    show(api);

    fireEvent.change(screen.getByLabelText("Find a system"), { target: { value: "jita" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));

    expect(await screen.findByText("1 system in a 3-jump range")).toBeDefined();
    expect(api.neighborhood).toHaveBeenLastCalledWith(30000142, 3);
    expect(screen.getByLabelText<HTMLInputElement>("Find a system").value).toBe("");

    fireEvent.change(screen.getByLabelText("Jumps"), { target: { value: "5" } });
    expect(await screen.findByText("1 system in a 5-jump range")).toBeDefined();
    expect(api.neighborhood).toHaveBeenLastCalledWith(30000142, 5);
  });

  it("loads again when the same system is picked after an error", async () => {
    const api = fakeApi();
    api.neighborhood.mockResolvedValueOnce({ kind: "error", code: "internal" });
    show(api);
    const pickJita = async () => {
      fireEvent.change(screen.getByLabelText("Find a system"), { target: { value: "jita" } });
      fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));
    };

    await pickJita();
    expect(await screen.findByText("Could not load the map. Try again.")).toBeDefined();
    await pickJita();

    expect(await screen.findByText("1 system in a 3-jump range")).toBeDefined();
    expect(api.neighborhood).toHaveBeenCalledTimes(2);
  });

  it("centres on a system clicked on the map", async () => {
    const api = fakeApi();
    api.neighborhood.mockImplementationOnce((start) =>
      Promise.resolve({
        kind: "ok",
        value: {
          start,
          box: { width: 1000, height: 1000 },
          systems: [
            { ...jita, distance: 0, point: { x: 50, y: 500 } },
            { ...jita, id: 30000144, name: "Perimeter", distance: 1, point: { x: 950, y: 500 } },
          ],
          connections: [{ from: 30000142, to: 30000144, kind: "stargate" }],
          sdeBuildNumber: 1,
        },
      }),
    );
    show(api);

    fireEvent.change(screen.getByLabelText("Find a system"), { target: { value: "jita" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Perimeter" }));

    expect(api.neighborhood).toHaveBeenLastCalledWith(30000144, 3);
  });

  it("switches to the universe map and back, keeping the search and hiding the other view", async () => {
    show(fakeApi());
    fireEvent.change(screen.getByLabelText("Find a system"), { target: { value: "ji" } });

    fireEvent.click(screen.getByRole("button", { name: "Universe" }));
    const map = await screen.findByRole("img", { name: "Universe map" });
    expect(screen.getByLabelText<HTMLInputElement>("Find a system").value).toBe("ji");
    expect(screen.queryByLabelText("Jumps")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Neighbourhood" }));
    expect(screen.getByLabelText<HTMLInputElement>("Find a system").value).toBe("ji");
    expect(screen.queryByRole("img", { name: "Universe map" })).toBeNull();
    // Hidden, not unmounted, so its zoom stays.
    expect(map.isConnected).toBe(true);
    expect(map.closest("[hidden]")).not.toBeNull();
  });

  it("centres the universe map on a system found there, and opens a clicked one", async () => {
    const api = fakeApi();
    show(api, universeWithJita);
    fireEvent.click(screen.getByRole("button", { name: "Universe" }));
    const map = await screen.findByRole("img", { name: "Universe map" });

    fireEvent.change(screen.getByLabelText("Find a system"), { target: { value: "jita" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Jita/ }));

    // Still the universe view, at 16x on Jita, ringed; the neighbourhood is ready behind it.
    expect(map.querySelector("g")?.getAttribute("transform")).toBe(
      "translate(-1100,-2700) scale(16)",
    );
    expect(map.querySelector("circle")?.parentElement?.getAttribute("transform")).toBe(
      "translate(100 200)",
    );
    expect(api.neighborhood).toHaveBeenLastCalledWith(30000142, 3);
    expect(screen.getByRole("img", { name: "Universe map" })).toBe(map);

    // A click on Perimeter's dot, drawn at 16x at (500 + 16 * 20, 500): its neighbourhood.
    fireEvent.click(map, { clientX: 820, clientY: 500 });
    expect(await screen.findByText("1 system in a 3-jump range")).toBeDefined();
    expect(api.neighborhood).toHaveBeenLastCalledWith(30000144, 3);
    expect(screen.queryByRole("img", { name: "Universe map" })).toBeNull();
  });

  it("opens the neighbourhood view for a J-space system found in the universe view", async () => {
    const thera = {
      id: 31000005,
      name: "Thera",
      securityStatus: -1,
      securityBand: "wormhole",
    } as const;
    const api = fakeApi();
    api.searchSystems.mockResolvedValue({ kind: "ok", value: { systems: [thera] } });
    api.neighborhood.mockResolvedValue({
      kind: "ok",
      value: {
        start: thera.id,
        box: { width: 1000, height: 1000 },
        systems: [{ ...thera, distance: 0, point: null }],
        connections: [],
        sdeBuildNumber: 1,
      },
    });
    show(api, universeWithJita);
    fireEvent.click(screen.getByRole("button", { name: "Universe" }));
    await screen.findByRole("img", { name: "Universe map" });

    fireEvent.change(screen.getByLabelText("Find a system"), { target: { value: "thera" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Thera/ }));

    // Not on the universe map, so the neighbourhood view says why there is no map.
    expect(await screen.findByText("No map for wormhole space.")).toBeDefined();
    expect(screen.queryByRole("img", { name: "Universe map" })).toBeNull();
    expect(api.neighborhood).toHaveBeenLastCalledWith(31000005, 3);
  });

  it("shows the CCP notice with a link to the licence in the footer", () => {
    show(fakeApi());

    const footer = screen.getByRole("contentinfo");
    expect(footer.textContent).toContain("This project is not affiliated with CCP.");
    expect(screen.getByRole("link", { name: "EVE Developer License" }).getAttribute("href")).toBe(
      "https://developers.eveonline.com/license-agreement",
    );
  });

  it("shows the SDE build of the map data in the footer", async () => {
    show(fakeApi());

    expect(await screen.findByText("Map data: SDE build 3772124")).toBeDefined();
  });

  it("leaves the map data line out when the universe file does not load", async () => {
    const source = { load: vi.fn(() => Promise.reject(new Error("offline"))) };
    show(fakeApi(), source);

    await waitFor(() => {
      expect(source.load).toHaveBeenCalled();
    });
    await act(async () => {}); // let the rejection settle and the page render again
    expect(screen.getByRole("contentinfo").textContent).not.toContain("Map data");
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
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("The EVE Online login did not finish.");
      expect(screen.getByRole("banner").contains(alert)).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
    });
  });

  it("keeps the character and says so when the log out fails", async () => {
    const auth = fakeAuth(pilot);
    auth.logout.mockResolvedValue({ kind: "error", code: "internal" });
    show(fakeApi(), universe, auth);

    fireEvent.click(await screen.findByRole("button", { name: "Log out" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Could not log out.");
    expect(screen.getByText("Some Pilot")).toBeTruthy();
    expect(auth.me).toHaveBeenCalledTimes(1);
  });
});
