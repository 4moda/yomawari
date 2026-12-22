import { createAwsHttpApiHandler, type AwsHttpApiEvent } from "./handler/aws-http-api.handler";
import { createNodeHttpServer } from "./handler/local-http.handler";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { createKillmailObserved } from "@yomawari/shared/domain/activity/killmail-observed.event";
import { SESSION_SECRETS_TOKEN } from "./application/identity/session-secrets.port";
import { KILLMAIL_EVENTS_TOKEN } from "./composition/local-feed.registry";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_SYSTEMS_PATH } from "@yomawari/shared/activity";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  type AuthMeResponse,
} from "@yomawari/shared/auth";
import { DIPLOMACY_SOVEREIGNTY_PATH } from "@yomawari/shared/diplomacy";
import { locationPath } from "@yomawari/shared/location";
import { gameWaypointPath } from "@yomawari/shared/game-client";
import { GAME_CLIENT_TOKEN, type GameClient } from "./application/game-client/game-client.port";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { INGEST_EVENTS_PATH } from "@yomawari/shared/ingest";
import { INTEL_REPORTS_PATH } from "@yomawari/shared/intel";
import { jumpBridgesPath, jumpBridgesSyncPath } from "@yomawari/shared/jump-bridges";
import { neighborhoodPath, SYSTEM_SEARCH_PATH } from "@yomawari/shared/map";
import { settingsPath } from "@yomawari/shared/settings";
import {
  ACTIVITY_SOURCE_TOKEN,
  type ActivitySource,
} from "./application/activity/activity-source.port";
import { createSystemActivity } from "@yomawari/shared/domain/activity/system-activity.value";
import {
  ANSIBLEX_SCOPES,
  ANSIBLEX_SOURCE_TOKEN,
} from "./application/cartography/ansiblex-source.port";
import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "./application/cartography/jump-bridge-set-repository.port";
import { MemoryJumpBridgeSetRepository } from "./infrastructure/cartography/jump-bridge/memory-jump-bridge-set.repository";
import { EsiAnsiblexClient } from "./infrastructure/cartography/jump-bridge/esi-ansiblex.client";
import { EsiDiplomacyClient } from "./infrastructure/diplomacy/esi-diplomacy.client";
import { SqliteJumpBridgeSetRepository } from "./infrastructure/cartography/jump-bridge/sqlite-jump-bridge-set.repository";
import { loadStarMap } from "./infrastructure/cartography/star-map.loader";
import { createApiApp, createApiContainer, ESI_SCOPES, type AppAuth } from "./composition-root";
import { createLocalApp, openLocalFeed } from "./local-composition-root";
import { registerMemoryStorage } from "./composition/memory.registry";
import { registerSqliteStorage } from "./composition/sqlite.registry";
import {
  CONTACTS_SOURCE_TOKEN,
  ESI_SCOPE_ALLIANCE_CONTACTS,
  ESI_SCOPE_CHAR_CONTACTS,
  type ContactsSource,
} from "./application/diplomacy/contacts-source.port";
import {
  SOVEREIGNTY_SOURCE_TOKEN,
  type SovereigntySource,
} from "./application/diplomacy/sovereignty-source.port";
import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import { createSovereignty } from "@yomawari/shared/domain/diplomacy/sovereignty.entity";
import type { EveSso } from "./application/identity/eve-sso.port";
import {
  REFRESH_TOKEN_PROTECTOR_TOKEN,
  type RefreshTokenProtector,
} from "./application/identity/refresh-token-protector.port";
import { SESSION_REPOSITORY_TOKEN } from "./application/identity/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "./application/identity/settings-repository.port";
import { MemorySessionRepository } from "./infrastructure/identity/session/memory-session.repository";
import { SqliteSessionRepository } from "./infrastructure/identity/session/sqlite-session.repository";
import { MemorySettingsRepository } from "./infrastructure/identity/settings/memory-settings.repository";
import { SqliteSettingsRepository } from "./infrastructure/identity/settings/sqlite-settings.repository";
import { openSqliteDatabase } from "./infrastructure/identity/sqlite-database.loader";
import { UnencryptedLocalRefreshTokenProtector } from "./infrastructure/identity/unencrypted-refresh-token-protector.client";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

function system(id: number, name: string, securityStatus: number, x: number) {
  return {
    id,
    name,
    securityStatus,
    securityBand: "high" as const,
    regionId: 10000002,
    constellationId: 20000020,
    position: { x: 0, y: 0, z: 0 },
    position2D: { x, y: 0 },
    universeMap: { x, y: 0 },
  };
}

/** A tiny map in the file format: Jita - Perimeter - Niyabainen in a line. */
const starMap = loadStarMap({
  formatVersion: 2,
  sde: { buildNumber: 3772124, releaseDate: "2026-12-02T11:06:48Z" },
  universeMapBox: { width: 10000, height: 10000 },
  regions: [{ id: 10000002, name: "The Forge" }],
  constellations: [{ id: 20000020, name: "Kimotoro", regionId: 10000002 }],
  systems: [
    system(30000142, "Jita", 0.945913, 0),
    system(30000144, "Perimeter", 0.954729, 10),
    system(30000145, "Niyabainen", 0.947663, 20),
    {
      id: 31000005,
      name: "Thera",
      securityStatus: -1.0,
      securityBand: "wormhole" as const,
      regionId: 11000031,
      constellationId: 21000324,
      position: { x: 0, y: 0, z: 0 },
      position2D: null,
      universeMap: null,
    },
  ],
  stargates: [
    { from: 30000142, to: 30000144 },
    { from: 30000144, to: 30000145 },
  ],
});

const WEB = "http://localhost:5173";

/** Stands in for CCP: logs in for the code "good" with the verifier "ver". */
const sso: EveSso = {
  startLogin: () => ({ url: "https://sso.test/authorize", state: "st", codeVerifier: "ver" }),
  exchangeCode: (code, verifier) =>
    code === "good" && verifier === "ver"
      ? Promise.resolve({
          characterId: toCharacterId(90000001),
          characterName: "Test Pilot",
          scopes: [],
          refreshToken: null,
        })
      : Promise.reject(new Error("invalid_grant")),
  refresh: () => Promise.reject(new Error("not used")),
  revoke: () => Promise.resolve(),
};

function auth(configured: boolean): AppAuth {
  return {
    registerStorage: registerMemoryStorage,
    sso: configured ? sso : null,
    webUrl: `${WEB}/`,
    secureCookies: false,
  };
}

function createApp(starMap: ReturnType<typeof loadStarMap>, auth: AppAuth) {
  return createApiApp(createApiContainer(starMap, auth), auth);
}

async function loginHeaders(app: ReturnType<typeof createApp>) {
  const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
    headers: { Cookie: "yomawari_login=st.ver" },
  });
  const cookie = callback.headers
    .getSetCookie()
    .find((line) => line.startsWith("yomawari_session="));
  if (cookie === undefined) throw new Error("Fake SSO did not issue a session");
  return { Cookie: cookie.split(";")[0] ?? "" };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ESI_SCOPES", () => {
  // The README lists the same ones for developers.eveonline.com.
  it("asks only for the scopes the features use", () => {
    expect(ESI_SCOPES).toEqual([
      "esi-location.read_location.v1",
      "esi-characters.read_contacts.v1",
      "esi-corporations.read_contacts.v1",
      "esi-alliances.read_contacts.v1",
      "esi-ui.write_waypoint.v1",
      "esi-ui.open_window.v1",
      "esi-location.read_online.v1",
      "esi-search.search_structures.v1",
      "esi-universe.read_structures.v1",
    ]);
  });
});

describe("createApp", () => {
  const app = createApp(starMap, auth(true));

  it("serves the health check", async () => {
    const response = await app.request(HEALTH_PATH);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", version: "dev" });
  });

  it("serves the neighbourhood of a system from the star map", async () => {
    const response = await app.request(`${neighborhoodPath(30000142)}?jumps=1`, {
      headers: await loginHeaders(app),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      start: 30000142,
      box: { width: 1000, height: 1000 },
      systems: [
        {
          id: 30000142,
          name: "Jita",
          securityStatus: 0.945913,
          securityBand: "high",
          distance: 0,
          point: { x: 50, y: 500 },
        },
        {
          id: 30000144,
          name: "Perimeter",
          securityStatus: 0.954729,
          securityBand: "high",
          distance: 1,
          point: { x: 950, y: 500 },
        },
      ],
      connections: [{ from: 30000142, to: 30000144, kind: "stargate" }],
      sdeBuildNumber: 3772124,
    });
  });

  it("answers bad query values with 400 and an unknown system with 404", async () => {
    const headers = await loginHeaders(app);
    const bad = await app.request(`${neighborhoodPath(30000142)}?jumps=99`, { headers });
    const unknown = await app.request(neighborhoodPath(30000001), { headers });

    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({
      error: { code: "badRequest", message: "jumps must be a whole number from 0 to 10" },
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ error: { code: "notFound" } });
  });

  it("serves the system name search from the star map", async () => {
    const headers = await loginHeaders(app);
    const found = await app.request(`${SYSTEM_SEARCH_PATH}?name=JI`, { headers });
    const tooShort = await app.request(`${SYSTEM_SEARCH_PATH}?name=J`, { headers });

    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({
      systemMatches: [
        { id: 30000142, name: "Jita", securityStatus: 0.945913, securityBand: "high" },
      ],
    });
    expect(tooShort.status).toBe(400);
  });

  it("returns 404 for unknown paths", async () => {
    const response = await app.request("/api/unknown");

    expect(response.status).toBe(404);
  });
});

describe("createApp login", () => {
  /** The `name=value` of each Set-Cookie header, by name. */
  function cookies(response: Response): Record<string, string> {
    return Object.fromEntries(
      response.headers.getSetCookie().map((line) => {
        const [pair = ""] = line.split(";");
        const at = pair.indexOf("=");
        return [pair.slice(0, at), pair.slice(at + 1)];
      }),
    );
  }

  it("logs in through CCP, knows the character, and logs out", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const app = createApp(starMap, auth(true));

    const login = await app.request(AUTH_LOGIN_PATH);
    expect(login.status).toBe(302);
    expect(login.headers.get("location")).toBe("https://sso.test/authorize");
    expect(cookies(login)).toEqual({ yomawari_login: "st.ver" });

    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe(`${WEB}/`);
    const secret = cookies(callback)["yomawari_session"] ?? "";
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const me = await app.request(AUTH_ME_PATH, {
      headers: { Cookie: `yomawari_session=${secret}` },
    });
    expect(await me.json()).toMatchObject({
      loginAvailable: true,
      session: { characterId: 90000001, characterName: "Test Pilot" },
    });

    const logout = await app.request(AUTH_LOGOUT_PATH, {
      method: "DELETE",
      headers: { Cookie: `yomawari_session=${secret}`, Origin: WEB },
    });
    expect(logout.status).toBe(204);
    expect(cookies(logout)).toEqual({ yomawari_session: "" });
    const after = await app.request(AUTH_ME_PATH, {
      headers: { Cookie: `yomawari_session=${secret}` },
    });
    expect(await after.json()).toEqual({ loginAvailable: true, session: null });
  });

  it("sends a waypoint to the game only for the session's own page and character", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    // A fake game client: nothing reaches ESI.
    const setWaypoint = vi.fn<GameClient["setWaypoint"]>(() => Promise.resolve());
    const writing: EveSso = {
      ...sso,
      exchangeCode: () =>
        Promise.resolve({
          characterId: toCharacterId(90000001),
          characterName: "Test Pilot",
          scopes: ["esi-ui.write_waypoint.v1"],
          refreshToken: "refresh-1",
        }),
      refresh: () =>
        Promise.resolve({
          characterId: toCharacterId(90000001),
          accessToken: "access-1",
          refreshToken: "refresh-1",
          scopes: ["esi-ui.write_waypoint.v1"],
          expiresAt: new Date(Date.now() + 600_000),
        }),
    };
    const container = createApiContainer(starMap, { ...auth(true), sso: writing });
    container.register(GAME_CLIENT_TOKEN, {
      useValue: {
        setWaypoint,
        openInformation: () => Promise.reject(new Error("not used")),
        isOnline: () => Promise.reject(new Error("not used")),
      },
    });
    const app = createApiApp(container, auth(true));
    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const secret = /yomawari_session=([^;]+)/.exec(callback.headers.get("set-cookie") ?? "")?.[1];
    const post = (headers: Record<string, string>) =>
      app.request(gameWaypointPath(90000001), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ characterId: 90000001, systemId: 30000142, mode: "waypoint" }),
      });
    const cookie = `yomawari_session=${secret ?? ""}`;

    expect((await post({ Origin: "http://evil.test", Cookie: cookie })).status).toBe(403);
    expect((await post({ "Sec-Fetch-Site": "cross-site", Cookie: cookie })).status).toBe(403);
    expect((await post({ Origin: WEB })).status).toBe(401);
    expect(setWaypoint).not.toHaveBeenCalled();

    const response = await post({ Origin: WEB, Cookie: cookie });
    expect(await response.json()).toEqual({ status: "sent" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(setWaypoint).toHaveBeenCalledExactlyOnceWith(30000142, false, "access-1");
  });

  it("refuses a logout DELETE from another origin", async () => {
    const app = createApp(starMap, auth(true));

    const response = await app.request(AUTH_LOGOUT_PATH, {
      method: "DELETE",
      headers: { Origin: "http://localhost:4000" },
    });

    expect(response.status).toBe(403);
  });

  it("serves user settings only to a logged-in session and refuses cross-origin PUT", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const app = createApp(starMap, auth(true));

    const anonymous = await app.request(settingsPath(90000001));
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("cache-control")).toBe("no-store");

    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const secret = cookies(callback)["yomawari_session"] ?? "";
    const sessionHeader = { Cookie: `yomawari_session=${secret}` };

    const defaults = await app.request(settingsPath(90000001), { headers: sessionHeader });
    expect(defaults.status).toBe(200);
    expect(await defaults.json()).toEqual({
      intelChannels: [],
      watchRange: 2,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
    });

    const saved = await app.request(settingsPath(90000001), {
      method: "PUT",
      headers: { ...sessionHeader, Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({
        intelChannels: ["  Delve Intel  ", "Querious Intel"],
        watchRange: 5,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      }),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({
      intelChannels: ["Delve Intel", "Querious Intel"],
      watchRange: 5,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
    });

    const reloaded = await app.request(settingsPath(90000001), { headers: sessionHeader });
    expect(await reloaded.json()).toEqual({
      intelChannels: ["Delve Intel", "Querious Intel"],
      watchRange: 5,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
    });

    const crossOrigin = await app.request(settingsPath(90000001), {
      method: "PUT",
      headers: {
        ...sessionHeader,
        Origin: "http://evil.test",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      }),
    });
    expect(crossOrigin.status).toBe(403);
  });

  it("does not expose the retired Intel routes", async () => {
    const app = createApp(starMap, auth(true));
    expect((await app.request(INTEL_REPORTS_PATH)).status).toBe(404);
    expect((await app.request(INGEST_EVENTS_PATH, { method: "POST" })).status).toBe(404);
  });

  it("serves jump bridges only to a logged-in session, validates input, and applies them to neighborhood", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const app = createApp(starMap, auth(true));

    const anonymousGet = await app.request(jumpBridgesPath(90000001));
    expect(anonymousGet.status).toBe(401);
    expect(anonymousGet.headers.get("cache-control")).toBe("no-store");

    const anonymousPut = await app.request(jumpBridgesPath(90000001), {
      method: "PUT",
      headers: { Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({ bridges: [] }),
    });
    expect(anonymousPut.status).toBe(401);

    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const secret = cookies(callback)["yomawari_session"] ?? "";
    const sessionHeader = { Cookie: `yomawari_session=${secret}` };
    const putHeaders = { ...sessionHeader, Origin: WEB, "Content-Type": "application/json" };

    const initial = await app.request(jumpBridgesPath(90000001), { headers: sessionHeader });
    expect(initial.status).toBe(200);
    expect(initial.headers.get("cache-control")).toBe("no-store");
    expect(await initial.json()).toEqual({ bridges: [] });

    // Save Ansiblex Jita <-> Niyabainen (given reversed to test normalization).
    const saved = await app.request(jumpBridgesPath(90000001), {
      method: "PUT",
      headers: putHeaders,
      body: JSON.stringify({ bridges: [{ from: 30000145, to: 30000142 }] }),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({
      bridges: [
        {
          from: 30000142,
          to: 30000145,
          kind: "jumpBridge",
        },
      ],
    });

    const reloaded = await app.request(jumpBridgesPath(90000001), { headers: sessionHeader });
    expect(reloaded.status).toBe(200);
    expect(await reloaded.json()).toEqual({
      bridges: [
        {
          from: 30000142,
          to: 30000145,
          kind: "jumpBridge",
        },
      ],
    });

    // Neighborhood reflects the user's Ansiblex when authenticated with jumpBridges=true (default).
    const authedMap = await app.request(`${neighborhoodPath(30000142)}?jumps=1`, {
      headers: sessionHeader,
    });
    expect(authedMap.status).toBe(200);
    expect(authedMap.headers.get("cache-control")).toBe("no-store");
    const authedBody = (await authedMap.json()) as {
      systems: { id: number }[];
      connections: { from: number; to: number; kind: string }[];
    };
    expect(authedBody.systems.map((s) => s.id)).toEqual([30000142, 30000144, 30000145]);
    expect(authedBody.connections).toEqual([
      { from: 30000142, to: 30000144, kind: "stargate" },
      { from: 30000142, to: 30000145, kind: "jumpBridge" },
      { from: 30000144, to: 30000145, kind: "stargate" },
    ]);

    // jumpBridges=false omits the user's Ansiblex and still requires a session.
    const disabledMap = await app.request(
      `${neighborhoodPath(30000142)}?jumps=1&jumpBridges=false`,
      { headers: sessionHeader },
    );
    expect(
      ((await disabledMap.json()) as { systems: { id: number }[] }).systems.map((s) => s.id),
    ).toEqual([30000142, 30000144]);
    const anonMap = await app.request(`${neighborhoodPath(30000142)}?jumps=1&jumpBridges=false`);
    expect(anonMap.status).toBe(401);

    // Invalid payloads return 400 badRequest (self-loop, duplicate, wormhole, unknown).
    for (const invalid of [
      { bridges: [{ from: 30000142, to: 30000142 }] },
      {
        bridges: [
          { from: 30000142, to: 30000145 },
          { from: 30000145, to: 30000142 },
        ],
      },
      { bridges: [{ from: 30000142, to: 31000005 }] },
      { bridges: [{ from: 30000142, to: 30009999 }] },
    ]) {
      const bad = await app.request(jumpBridgesPath(90000001), {
        method: "PUT",
        headers: putHeaders,
        body: JSON.stringify(invalid),
      });
      expect(bad.status).toBe(400);
      expect(await bad.json()).toMatchObject({ error: { code: "badRequest" } });
    }

    // Cross-origin PUT is refused with 403.
    const crossOrigin = await app.request(jumpBridgesPath(90000001), {
      method: "PUT",
      headers: {
        ...sessionHeader,
        Origin: "http://evil.test",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ bridges: [] }),
    });
    expect(crossOrigin.status).toBe(403);
  });

  it("answers 503 for the login without SSO settings, and me says login is unavailable", async () => {
    const app = createApp(starMap, auth(false));

    const login = await app.request(AUTH_LOGIN_PATH);
    const me = await app.request(AUTH_ME_PATH);

    expect(login.status).toBe(503);
    expect(await login.json()).toEqual({
      error: { code: "unavailable", message: "SSO not configured" },
    });
    expect(await me.json()).toEqual({ loginAvailable: false, session: null });
  });
});

describe("Ansiblex partial visibility characterization (#48)", () => {
  it("replaces on verified partial or empty search and retains SQLite data on failed verification", async () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const pilot = toCharacterId(90000001);
      const scopedAuth: AppAuth = {
        ...auth(true),
        registerStorage: (container) => {
          registerSqliteStorage(container, db);
        },
        sso: {
          ...sso,
          async exchangeCode(code, verifier) {
            return {
              ...(await sso.exchangeCode(code, verifier)),
              scopes: ANSIBLEX_SCOPES,
              refreshToken: "fixture-ansiblex-refresh",
            };
          },
          refresh: () =>
            Promise.resolve({
              characterId: pilot,
              accessToken: "fixture-ansiblex-access",
              expiresAt: new Date(Date.now() + 60_000),
              scopes: ANSIBLEX_SCOPES,
              refreshToken: null,
            }),
        },
      };
      const pilotInfo = () => Response.json({ corporation_id: 1, alliance_id: 42 });
      const sovereignty = () =>
        Response.json(
          {
            solar_systems: [30000142, 30000144, 30000145].map((solar_system_id) => ({
              solar_system_id,
              claim: { alliance: { alliance_id: 42, corporation_id: 1 } },
            })),
          },
          { headers: { Expires: new Date(0).toUTCString() } }, // Read again by every sync.
        );
      const structure = (solar_system_id: number, name: string) =>
        Response.json({ type_id: 35841, solar_system_id, name });
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(Response.json({ structure: [101, 102, 103, 104] }))
        .mockResolvedValueOnce(structure(30000145, "Niyabainen » Jita - Alpha"))
        .mockResolvedValueOnce(structure(30000142, "Jita » Niyabainen - Beta"))
        .mockResolvedValueOnce(structure(30000144, "Perimeter » Niyabainen - Gamma"))
        .mockResolvedValueOnce(structure(30000145, "Niyabainen » Perimeter - Delta"))
        .mockResolvedValueOnce(pilotInfo())
        .mockResolvedValueOnce(sovereignty())
        // The search silently omits both a reverse-side structure and a previously saved pair.
        .mockResolvedValueOnce(Response.json({ structure: [101] }))
        .mockResolvedValueOnce(structure(30000145, "Niyabainen » Jita - Alpha"))
        .mockResolvedValueOnce(pilotInfo())
        .mockResolvedValueOnce(sovereignty());
      const container = createApiContainer(starMap, scopedAuth);
      container.register(ANSIBLEX_SOURCE_TOKEN, {
        useValue: new EsiAnsiblexClient(new EsiDiplomacyClient(fetch), fetch),
      });
      const app = createApiApp(container, scopedAuth);
      const headers = { ...(await loginHeaders(app)), Origin: WEB };
      const sync = () => app.request(jumpBridgesSyncPath(pilot), { method: "POST", headers });
      const list = () => app.request(jumpBridgesPath(pilot), { headers });
      const first = { from: 30000142, to: 30000145, kind: "jumpBridge" };
      const second = { from: 30000144, to: 30000145, kind: "jumpBridge" };

      const seeded = await sync();
      expect(seeded.status).toBe(200);
      expect(await seeded.json()).toEqual({ bridges: [first, second] });
      expect(await (await list()).json()).toEqual({ bridges: [first, second] });

      // A successful search replaces the set, even if some previously saved pairs are omitted.
      const partial = await sync();
      expect(partial.status).toBe(200);
      expect(await partial.json()).toEqual({ bridges: [first] });
      expect(await (await list()).json()).toEqual({ bridges: [first] });
      const row = () =>
        db.prepare("SELECT body FROM jump_bridge_sets WHERE id = ?").get("character:90000001");
      const partialRow = row();
      if (typeof partialRow?.body !== "string") throw new Error("Expected saved Ansiblex evidence");
      const partialBody = JSON.parse(partialRow.body) as Record<string, unknown>;
      expect(partialBody.bridges).toEqual([{ from: first.from, to: first.to }]);
      expect(typeof partialBody.lastVerifiedSyncAtMs).toBe("number");

      expect(fetch).toHaveBeenCalledTimes(11);
      const partialReads = fetch.mock.calls.slice(7).map(([url]) => {
        if (typeof url !== "string") throw new Error("Expected an ESI URL");
        return new URL(url).pathname;
      });
      expect(partialReads).toEqual([
        "/characters/90000001/search",
        "/universe/structures/101",
        "/characters/90000001",
        "/sovereignty/systems",
      ]);

      for (const missingDetail of [
        Response.json({ error: "Synthetic forbidden" }, { status: 403 }),
        structure(30000142, "Niyabainen » Jita - Mismatched origin"),
      ]) {
        fetch
          .mockResolvedValueOnce(Response.json({ structure: [101, 102] }))
          .mockResolvedValueOnce(structure(30000145, "Niyabainen » Jita - Alpha"))
          .mockResolvedValueOnce(missingDetail);
        if (missingDetail.ok)
          fetch.mockResolvedValueOnce(pilotInfo()).mockResolvedValueOnce(sovereignty());
        expect((await sync()).status).toBe(503);
        expect(await (await list()).json()).toEqual({ bridges: [first] });
        expect(row()).toEqual(partialRow);
      }
      fetch.mockResolvedValueOnce(Response.json({ error: "Malformed HTTP 200" }));
      expect((await sync()).status).toBe(503);
      expect(await (await list()).json()).toEqual({ bridges: [first] });
      expect(row()).toEqual(partialRow);

      fetch.mockResolvedValueOnce(Response.json({ structure: [] }));
      const empty = await sync();
      expect(empty.status).toBe(200);
      expect(await empty.json()).toEqual({ bridges: [] });
      expect(await (await list()).json()).toEqual({ bridges: [] });
      const emptyRow = row();
      if (typeof emptyRow?.body !== "string") throw new Error("Expected empty Ansiblex evidence");
      const emptyBody = JSON.parse(emptyRow.body) as Record<string, unknown>;
      expect(emptyBody.bridges).toEqual([]);
      expect(typeof emptyBody.lastVerifiedSyncAtMs).toBe("number");
    } finally {
      db.close();
    }
  });
});

describe("DI storage swapping", () => {
  it("resolves SQLite repositories via registerSqliteStorage and persists sessions/settings in :memory: SQLite", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const db = openSqliteDatabase(":memory:");
    try {
      const sqliteAuth: AppAuth = {
        registerStorage: (container) => {
          registerSqliteStorage(container, db);
        },
        sso,
        webUrl: `${WEB}/`,
        secureCookies: false,
      };
      const container = createApiContainer(starMap, sqliteAuth);
      expect(container.resolve(REFRESH_TOKEN_PROTECTOR_TOKEN)).toBeInstanceOf(
        UnencryptedLocalRefreshTokenProtector,
      );
      expect(container.resolve(SESSION_REPOSITORY_TOKEN)).toBeInstanceOf(SqliteSessionRepository);
      expect(container.resolve(SETTINGS_REPOSITORY_TOKEN)).toBeInstanceOf(SqliteSettingsRepository);
      expect(container.resolve(JUMP_BRIDGE_SET_REPOSITORY_TOKEN)).toBeInstanceOf(
        SqliteJumpBridgeSetRepository,
      );

      const app = createApp(starMap, sqliteAuth);
      const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
        headers: { Cookie: "yomawari_login=st.ver" },
      });
      const sessionCookie = callback.headers
        .getSetCookie()
        .map((line) => line.split(";")[0] ?? "")
        .find((pair) => pair.startsWith("yomawari_session="));
      expect(sessionCookie).toBeDefined();
      const headers = { Cookie: sessionCookie ?? "" };

      const saved = await app.request(settingsPath(90000001), {
        method: "PUT",
        headers: { ...headers, Origin: WEB, "Content-Type": "application/json" },
        body: JSON.stringify({
          intelChannels: ["Delve"],
          watchRange: 4,
          locale: "en",
          reportMinutes: 10,
          alertJumps: 5,
          alertSound: true,
        }),
      });
      expect(saved.status).toBe(200);

      const reloaded = await app.request(settingsPath(90000001), { headers });
      expect(await reloaded.json()).toEqual({
        intelChannels: ["Delve"],
        watchRange: 4,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      });

      const savedBridges = await app.request(jumpBridgesPath(90000001), {
        method: "PUT",
        headers: { ...headers, Origin: WEB, "Content-Type": "application/json" },
        body: JSON.stringify({ bridges: [{ from: 30000142, to: 30000145 }] }),
      });
      expect(savedBridges.status).toBe(200);
      const reloadedBridges = await app.request(jumpBridgesPath(90000001), { headers });
      expect(await reloadedBridges.json()).toEqual({
        bridges: [
          {
            from: 30000142,
            to: 30000145,
            kind: "jumpBridge",
          },
        ],
      });
    } finally {
      db.close();
    }
  });

  it("switches between Memory and SQLite registries on the same composition root", () => {
    const memoryContainer = createApiContainer(starMap, auth(false));
    expect(memoryContainer.resolve(SESSION_REPOSITORY_TOKEN)).toBeInstanceOf(
      MemorySessionRepository,
    );
    expect(memoryContainer.resolve(SETTINGS_REPOSITORY_TOKEN)).toBeInstanceOf(
      MemorySettingsRepository,
    );
    expect(memoryContainer.resolve(JUMP_BRIDGE_SET_REPOSITORY_TOKEN)).toBeInstanceOf(
      MemoryJumpBridgeSetRepository,
    );

    const db = openSqliteDatabase(":memory:");
    try {
      const container = createApiContainer(starMap, {
        registerStorage: (c) => {
          registerSqliteStorage(c, db);
        },
        sso: null,
        webUrl: `${WEB}/`,
        secureCookies: false,
      });

      // Individual tokens can still be overridden directly in tests.
      container.register(SESSION_REPOSITORY_TOKEN, { useClass: MemorySessionRepository });
      expect(container.resolve(SESSION_REPOSITORY_TOKEN)).toBeInstanceOf(MemorySessionRepository);
      expect(container.resolve(SETTINGS_REPOSITORY_TOKEN)).toBeInstanceOf(SqliteSettingsRepository);
      expect(container.resolve(JUMP_BRIDGE_SET_REPOSITORY_TOKEN)).toBeInstanceOf(
        SqliteJumpBridgeSetRepository,
      );
    } finally {
      db.close();
    }
  });

  it("allows overriding repositories with explicit instances via registerStorage", () => {
    const sessions = new MemorySessionRepository();
    const settings = new MemorySettingsRepository();
    const container = createApiContainer(starMap, {
      registerStorage: (c) => {
        c.register(SESSION_REPOSITORY_TOKEN, { useValue: sessions });
        c.register(SETTINGS_REPOSITORY_TOKEN, { useValue: settings });
      },
      sso: null,
      webUrl: `${WEB}/`,
      secureCookies: false,
    });

    expect(container.resolve(SESSION_REPOSITORY_TOKEN)).toBe(sessions);
    expect(container.resolve(SETTINGS_REPOSITORY_TOKEN)).toBe(settings);
  });

  it("protects credentials at login, reads the profile without decrypting, and decrypts for logout", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const db = openSqliteDatabase(":memory:");
    const protect = vi.fn((plaintext: string) =>
      Promise.resolve(`sealed:${Buffer.from(plaintext, "utf8").toString("base64url")}`),
    );
    const unprotect = vi.fn((stored: string) =>
      stored.startsWith("sealed:")
        ? Promise.resolve(Buffer.from(stored.slice("sealed:".length), "base64url").toString("utf8"))
        : Promise.reject(new Error("unsealed token")),
    );
    const protector: RefreshTokenProtector = { protect, unprotect };
    const tokenSecret = "sso-issued-refresh-secret";
    const revoke = vi.fn<EveSso["revoke"]>(() => Promise.resolve());
    const ssoWithRefresh: EveSso = {
      ...sso,
      revoke,
      exchangeCode: () =>
        Promise.resolve({
          characterId: toCharacterId(90000001),
          characterName: "Test Pilot",
          scopes: [],
          refreshToken: tokenSecret,
        }),
    };
    try {
      const sqliteAuth: AppAuth = {
        registerStorage: (c) => {
          registerSqliteStorage(c, db);
        },
        sso: ssoWithRefresh,
        webUrl: `${WEB}/`,
        secureCookies: false,
      };
      const container = createApiContainer(starMap, sqliteAuth);
      container.register(REFRESH_TOKEN_PROTECTOR_TOKEN, { useValue: protector });
      const app = createApiApp(container, sqliteAuth);

      const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
        headers: { Cookie: "yomawari_login=st.ver" },
      });
      expect(callback.status).toBe(302);
      expect(protect).toHaveBeenCalledExactlyOnceWith(tokenSecret);

      const raw = db.prepare("SELECT body FROM sessions").get() as { body: string };
      expect(raw.body).not.toContain(tokenSecret);

      const sessionCookie = callback.headers
        .getSetCookie()
        .map((line) => line.split(";")[0] ?? "")
        .find((pair) => pair.startsWith("yomawari_session="));
      const me = await app.request(AUTH_ME_PATH, {
        headers: { Cookie: sessionCookie ?? "" },
      });
      expect(me.status).toBe(200);
      expect(unprotect).not.toHaveBeenCalled();
      expect(await me.json()).toMatchObject({
        loginAvailable: true,
        session: { characterId: 90000001, characterName: "Test Pilot" },
      });
      const loggedOut = await app.request(AUTH_LOGOUT_PATH, {
        method: "DELETE",
        headers: { Cookie: sessionCookie ?? "", Origin: WEB },
      });
      expect(loggedOut.status).toBe(204);
      expect(unprotect).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledExactlyOnceWith(tokenSecret);
    } finally {
      db.close();
    }
  });
});

describe("createApp diplomacy", () => {
  const diplomacySso: EveSso = {
    startLogin: () => ({ url: "https://sso.test/authorize", state: "st", codeVerifier: "ver" }),
    exchangeCode: (code, verifier) =>
      code === "good" && verifier === "ver"
        ? Promise.resolve({
            characterId: toCharacterId(90000001),
            characterName: "Test Pilot",
            scopes: [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_ALLIANCE_CONTACTS],
            refreshToken: "refresh-1",
          })
        : Promise.reject(new Error("invalid_grant")),
    refresh: (refreshToken) =>
      refreshToken === "refresh-1"
        ? Promise.resolve({
            characterId: toCharacterId(90000001),
            accessToken: "access-1",
            expiresAt: new Date(Date.now() + 20 * 60 * 1000),
            scopes: [ESI_SCOPE_CHAR_CONTACTS, ESI_SCOPE_ALLIANCE_CONTACTS],
            refreshToken: "refresh-1",
          })
        : Promise.reject(new Error("invalid_grant")),
    revoke: () => Promise.resolve(),
  };

  const diplomacyAuth: AppAuth = {
    registerStorage: registerMemoryStorage,
    sso: diplomacySso,
    webUrl: `${WEB}/`,
    secureCookies: false,
  };

  const stubSovereignty: SovereigntySource = {
    fetchSovereigntyMap: () =>
      Promise.resolve([
        createSovereignty({
          systemId: 30004759,
          allianceId: 99000002,
          corporationId: 98000002,
          factionId: null,
        }),
        createSovereignty({
          systemId: 30000142,
          allianceId: null,
          corporationId: null,
          factionId: null,
        }),
        createSovereignty({
          systemId: 30001000,
          allianceId: 99000001,
          corporationId: 98000001,
          factionId: null,
        }),
        createSovereignty({
          systemId: 30002000,
          allianceId: null,
          corporationId: null,
          factionId: 500001,
        }),
      ]),
  };

  const stubContacts: ContactsSource = {
    fetchAffiliation: () => Promise.resolve({ corporationId: 98000001, allianceId: 99000001 }),
    fetchContacts: () =>
      Promise.resolve({
        character: {
          status: "loaded",
          list: createContactList("character", [
            { targetKind: "alliance", targetId: 99000002, standing: -10 },
          ]),
        },
        corporation: { status: "notRequested" },
        alliance: { status: "notRequested" },
      }),
  };

  function sessionCookieFrom(response: Response): string {
    return (
      response.headers
        .getSetCookie()
        .map((line) => line.split(";")[0] ?? "")
        .find((pair) => pair.startsWith("yomawari_session=")) ?? ""
    );
  }

  it("requires a session for sovereignty and evicts tokens on logout", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const container = createApiContainer(starMap, diplomacyAuth);
    container.register(SOVEREIGNTY_SOURCE_TOKEN, { useValue: stubSovereignty });
    container.register(CONTACTS_SOURCE_TOKEN, { useValue: stubContacts });
    const app = createApiApp(container, diplomacyAuth);

    const anonymous = await app.request(DIPLOMACY_SOVEREIGNTY_PATH);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("cache-control")).toBe("no-store");

    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const sessionCookie = sessionCookieFrom(callback);
    expect(sessionCookie).not.toBe("");

    const authed = await app.request(DIPLOMACY_SOVEREIGNTY_PATH, {
      headers: { Cookie: sessionCookie },
    });
    expect(authed.status).toBe(200);
    expect(authed.headers.get("cache-control")).toBe("private, max-age=300");
    expect(await authed.json()).toEqual({
      sovereignties: [
        { systemId: 30004759, allianceId: 99000002, corporationId: 98000002, factionId: null },
        { systemId: 30001000, allianceId: 99000001, corporationId: 98000001, factionId: null },
        { systemId: 30002000, allianceId: null, corporationId: null, factionId: 500001 },
      ],
    });

    // Logging out deletes the session and evicts the cached ESI access token.
    const logout = await app.request(AUTH_LOGOUT_PATH, {
      method: "DELETE",
      headers: { Cookie: sessionCookie, Origin: WEB },
    });
    expect(logout.status).toBe(204);

    const afterLogout = await app.request(DIPLOMACY_SOVEREIGNTY_PATH, {
      headers: { Cookie: sessionCookie },
    });
    expect(afterLogout.status).toBe(401);
    expect(afterLogout.headers.get("cache-control")).toBe("no-store");
    expect(afterLogout.headers.getSetCookie().join(";")).toContain("yomawari_session=;");
  });

  it("serves the location API: 401 when logged out, 403 scopeMissing without the location scope", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const app = createApp(starMap, diplomacyAuth);

    expect((await app.request(locationPath(90000001))).status).toBe(401);

    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const authed = await app.request(locationPath(90000001), {
      headers: { Cookie: sessionCookieFrom(callback) },
    });
    expect(authed.status).toBe(403);
    expect(await authed.json()).toMatchObject({
      error: { code: "forbidden", reason: "scopeMissing" },
    });
  });

  it("returns 503 unavailable with Cache-Control: no-store when upstream sovereignty fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const container = createApiContainer(starMap, diplomacyAuth);
    container.register(SOVEREIGNTY_SOURCE_TOKEN, {
      useValue: { fetchSovereigntyMap: () => Promise.reject(new Error("ESI answered 503")) },
    });
    container.register(CONTACTS_SOURCE_TOKEN, { useValue: stubContacts });
    const app = createApiApp(container, diplomacyAuth);

    const response = await app.request(DIPLOMACY_SOVEREIGNTY_PATH, {
      headers: await loginHeaders(app),
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: {
        code: "unavailable",
        message: "Sovereignty data is temporarily unavailable",
      },
    });
  });
});

describe("createApp activity", () => {
  it("serves ESI activity sorted by systemId ascending", async () => {
    const now = new Date();
    const stubActivity: ActivitySource = {
      fetchSystemActivity: () =>
        Promise.resolve([
          createSystemActivity({
            systemId: 30000145,
            shipJumps: 40,
            shipKills: 2,
            podKills: 1,
            npcKills: 15,
            observedAt: now,
          }),
          createSystemActivity({
            systemId: 30000142,
            shipJumps: 900,
            shipKills: 0,
            podKills: 0,
            npcKills: 5,
            observedAt: now,
          }),
        ]),
    };

    const container = createApiContainer(starMap, auth(true));
    container.register(ACTIVITY_SOURCE_TOKEN, { useValue: stubActivity });
    const app = createApiApp(container, auth(true));

    const response = await app.request(ACTIVITY_SYSTEMS_PATH, { headers: await loginHeaders(app) });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, max-age=300");
    const body = (await response.json()) as { systemActivities: unknown[] };
    expect(body.systemActivities).toEqual([
      {
        systemId: 30000142,
        shipJumps: 900,
        shipKills: 0,
        podKills: 0,
        npcKills: 5,
        observedAt: now.toISOString(),
      },
      {
        systemId: 30000145,
        shipJumps: 40,
        shipKills: 2,
        podKills: 1,
        npcKills: 15,
        observedAt: now.toISOString(),
      },
    ]);
  });

  it("returns 503 when ESI fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failingContainer = createApiContainer(starMap, auth(true));
    failingContainer.register(ACTIVITY_SOURCE_TOKEN, {
      useValue: {
        fetchSystemActivity: () => Promise.reject(new Error("ESI answered 503")),
      },
    });
    const failingApp = createApiApp(failingContainer, auth(true));

    const unavailable = await failingApp.request(ACTIVITY_SYSTEMS_PATH, {
      headers: await loginHeaders(failingApp),
    });
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({
      error: {
        code: "unavailable",
        message: "System activity data is temporarily unavailable",
      },
    });
  });
});

describe("local event stream", () => {
  const origin = "http://127.0.0.1:4201";
  const base = "http://127.0.0.1:3128";
  const sockets = new Set<WebSocket>();
  const options = { ...auth(true), webUrl: origin };

  async function setup(persistentFeed: string | null = null) {
    const container = createApiContainer(starMap, options);
    const { state: feedState, feed } = openLocalFeed(container, persistentFeed);
    const local = createLocalApp(container, options);
    const server = createNodeHttpServer(local.app, "127.0.0.1");
    local.attach(server);
    server.listen(3128, "127.0.0.1");
    try {
      await once(server, "listening");
    } catch (error) {
      local.close();
      feedState.close();
      throw error;
    }
    const close = async () => {
      for (const socket of sockets) socket.terminate();
      sockets.clear();
      local.close();
      await new Promise<void>((resolve) => {
        server.close(() => {
          feedState.close();
          resolve();
        });
      });
    };
    return { container, local, close, feed };
  }

  async function current(cookie?: string, query = "") {
    const response = await fetch(base + AUTH_ME_PATH + query, {
      headers: { Connection: "close", ...(cookie === undefined ? {} : { Cookie: cookie }) },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return (await response.json()) as AuthMeResponse;
  }

  function connect(url: string, cookie?: string, from = origin) {
    const socket = new WebSocket(url, {
      origin: from,
      headers: cookie === undefined ? {} : { Cookie: cookie },
    });
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    return socket;
  }

  async function refused(url: string, status: number, cookie?: string, from?: string) {
    const socket = connect(url, cookie, from);
    await expect(once(socket, "open")).rejects.toThrow(
      `Unexpected server response: ${String(status)}`,
    );
  }

  it("keeps API and authenticated file routes available when the persistent feed is unusable", async () => {
    const directory = mkdtempSync(join(tmpdir(), "yomawari-local-feed-"));
    const invalid = join(directory, "invalid.sqlite");
    writeFileSync(invalid, "not a SQLite database".repeat(10));
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const running = await setup(invalid);
    try {
      expect(running.feed).toBeNull();
      expect(error).toHaveBeenCalledWith(
        "zKillboard feed: off, cannot use its state file:",
        expect.any(Error),
      );
      const health = await fetch(base + HEALTH_PATH, { headers: { Connection: "close" } });
      expect(health.status).toBe(200);
      const path = "/killmails/v1/latest.json";
      const denied = await fetch(base + path, { headers: { Connection: "close" } });
      expect(denied.status).toBe(401);
      expect(denied.headers.get("cache-control")).toBe("no-store");
      const cookie = await loginHeaders(running.local.app);
      const empty = await fetch(base + path, { headers: { Connection: "close", ...cookie } });
      expect(empty.status).toBe(404);
      expect(await empty.json()).toEqual({
        error: { code: "notFound", message: "File not found" },
      });
    } finally {
      await running.close();
      rmSync(directory, { recursive: true });
    }
  });

  it("issues a reusable URL after login, delivers the AsyncAPI envelope and disconnects on logout", async () => {
    const { container, local, close } = await setup();
    try {
      expect(await current()).toEqual({ loginAvailable: true, session: null, eventStream: null });
      const { Cookie } = await loginHeaders(local.app);
      const stream = (await current(Cookie)).eventStream;
      if (stream == null) throw new Error("Expected an event stream");
      expect(await current(Cookie, "?v=1")).toMatchObject({ eventStream: stream });
      expect(await current(Cookie, "?v=2")).toMatchObject({ eventStream: null });
      expect(new URL(stream.url).origin).toBe("ws://127.0.0.1:3128");
      await refused(stream.url, 403, Cookie, "http://127.0.0.1:4200");
      await refused(stream.url, 401);
      const other = await loginHeaders(local.app);
      await refused(stream.url, 401, other.Cookie);
      await refused(stream.url.replace("v=1", "v=2"), 400, Cookie);

      const socket = connect(stream.url, Cookie);
      await once(socket, "open");
      const at = new Date("2026-12-16T10:00:00Z");
      const occurredAt = new Date(at.getTime() - 3000);
      const publishedMs = at.getTime() - 1000;
      const victim = {
        characterId: 90000001,
        corporationId: null,
        allianceId: null,
        shipTypeId: 670,
        shipGroupId: 29,
      };
      const kill = createKillmail({
        id: 10,
        systemId: 30000142,
        occurredAt,
        victim,
        attackers: [],
        totalValue: 99,
      });
      const events = container.resolve(KILLMAIL_EVENTS_TOKEN);
      const frame = once(socket, "message");
      events.emit(
        "killmail.observed",
        createKillmailObserved(kill, at),
        { kill, publishedMs, sequence: 42 },
        {
          killmail: {
            ...kill,
            sequence: 42,
            occurredAt: occurredAt.toISOString(),
            publishedAt: new Date(publishedMs).toISOString(),
          },
          names: { 670: "Capsule" },
          tickers: {},
        },
      );
      const [payload, isBinary] = (await frame) as [Buffer, boolean];
      expect(isBinary).toBe(false);
      const body = JSON.parse(payload.toString()) as { id: string };
      expect(body.id).toMatch(/^[a-f0-9-]{36}$/);
      expect(body).toEqual({
        v: 1,
        type: "killmail.observed",
        id: body.id,
        at: at.toISOString(),
        killmails: [
          {
            ...kill,
            sequence: 42,
            occurredAt: occurredAt.toISOString(),
            publishedAt: new Date(publishedMs).toISOString(),
          },
        ],
        names: { 670: "Capsule" },
        tickers: {},
      });
      const large = createKillmail({ ...kill, attackers: Array<typeof victim>(500).fill(victim) });
      const oversized = once(socket, "message");
      events.emit(
        "killmail.observed",
        createKillmailObserved(large, at),
        { kill: large, publishedMs, sequence: 43 },
        {
          killmail: {
            ...large,
            sequence: 43,
            cursor: 10_044,
            occurredAt: occurredAt.toISOString(),
            publishedAt: new Date(publishedMs).toISOString(),
          },
          names: {},
          tickers: {},
        },
        true,
      );
      const [omitted] = (await oversized) as [Buffer];
      expect(omitted.byteLength).toBeLessThanOrEqual(30_000);
      expect(JSON.parse(omitted.toString())).toMatchObject({
        killmails: [],
        replay: true,
        omitted: [
          {
            id: 10,
            sequence: 43,
            cursor: 10_044,
            systemId: 30000142,
            occurredAt: occurredAt.toISOString(),
          },
        ],
        names: {},
        tickers: {},
      });

      const ended = once(socket, "close");
      const logout = await fetch(base + AUTH_LOGOUT_PATH, {
        method: "DELETE",
        headers: { Cookie, Origin: origin, Connection: "close" },
      });
      expect(logout.status).toBe(204);
      await ended;
      expect(await current(Cookie)).toMatchObject({ session: null, eventStream: null });
      await refused(stream.url, 401, Cookie);
    } finally {
      await close();
    }
  });

  it("refuses a changed-scope ticket at upgrade and ends an already verified socket on scope changes", async () => {
    const { container, local, close } = await setup();
    try {
      const { Cookie } = await loginHeaders(local.app);
      const sessions = container.resolve(SESSION_REPOSITORY_TOKEN);
      const id = container
        .resolve(SESSION_SECRETS_TOKEN)
        .idOf(Cookie.slice("yomawari_session=".length));
      const session = await sessions.get(id);
      if (session === null) throw new Error("Expected a session");
      const scopes = ["esi-characters.read_contacts.v1", "esi-location.read_location.v1"];
      await sessions.put({ ...session, scopes });
      const stream = (await current(Cookie)).eventStream;
      if (stream == null) throw new Error("Expected a stream");
      await sessions.put({ ...session, scopes: [...scopes].reverse() });
      expect((await current(Cookie)).eventStream).toEqual(stream);
      const socket = connect(stream.url, Cookie);
      await once(socket, "open");

      const ended = once(socket, "close");
      await sessions.put({ ...session, scopes: scopes.slice(1) });
      await refused(stream.url, 401, Cookie);
      await ended;
      const refreshed = (await current(Cookie)).eventStream;
      if (refreshed == null) throw new Error("Expected a replacement stream");
      expect(refreshed.url).not.toBe(stream.url);
      await once(connect(refreshed.url, Cookie), "open");
    } finally {
      await close();
    }
  });

  it("bounds the connection deadline by the session and revalidates idle sockets", async () => {
    const { container, local, close } = await setup();
    try {
      const { Cookie } = await loginHeaders(local.app);
      const sessions = container.resolve(SESSION_REPOSITORY_TOKEN);
      const id = container
        .resolve(SESSION_SECRETS_TOKEN)
        .idOf(Cookie.slice("yomawari_session=".length));
      const session = await sessions.get(id);
      if (session === null) throw new Error("Expected a session");
      const expiresAt = new Date(Date.now() + 120_000);
      await sessions.put({ ...session, expiresAt });
      const stream = (await current(Cookie)).eventStream;
      if (stream == null) throw new Error("Expected an event stream");
      expect(stream.expiresAt).toBe(expiresAt.toISOString());
      const socket = connect(stream.url, Cookie);
      await once(socket, "open");
      const ended = once(socket, "close");
      await sessions.put({ ...session, expiresAt: new Date(Date.now() - 1) });
      await ended;
      await refused(stream.url, 401, Cookie);
      expect(await current(Cookie)).toMatchObject({ session: null, eventStream: null });
    } finally {
      await close();
    }
  });
});

describe("createAwsHttpApiHandler smoke with createApp", () => {
  function v2Event(
    rawPath: string,
    options: {
      readonly method?: string;
      readonly rawQueryString?: string;
      readonly cookies?: readonly string[];
      readonly headers?: Readonly<Record<string, string>>;
      readonly body?: string;
      readonly isBase64Encoded?: boolean;
    } = {},
  ): AwsHttpApiEvent {
    const method = options.method ?? "GET";
    return {
      version: "2.0",
      routeKey: "ANY /api/{proxy+}",
      rawPath,
      rawQueryString: options.rawQueryString ?? "",
      ...(options.cookies !== undefined ? { cookies: options.cookies } : {}),
      headers: { host: "app.example.test", ...options.headers },
      pathParameters: { proxy: rawPath.replace(/^\/api\//, "") },
      ...(options.body !== undefined ? { body: options.body } : {}),
      isBase64Encoded: options.isBase64Encoded ?? false,
      requestContext: {
        accountId: "123456789012",
        apiId: "smokeapi",
        domainName: "app.example.test",
        domainPrefix: "app",
        http: {
          method,
          path: rawPath,
          protocol: "HTTP/1.1",
          sourceIp: "198.51.100.1",
          userAgent: "vitest",
        },
        requestId: "smoke-req",
        routeKey: "ANY /api/{proxy+}",
        stage: "$default",
        time: "18/Dec/2026:00:00:00 +0000",
        timeEpoch: 1797552000000,
      },
    };
  }

  function cookiePair(setCookie: string): string {
    return setCookie.split(";", 1)[0] ?? "";
  }

  it("serves health, SSO login/callback cookies, authenticated base64 PUT, and 204 logout over payload v2", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const webUrl = "https://app.example.test";
    const app = createApp(starMap, {
      registerStorage: registerMemoryStorage,
      sso,
      webUrl,
      secureCookies: true,
      version: "v-smoke",
    });
    const invoke = createAwsHttpApiHandler(app);

    const health = await invoke(v2Event(HEALTH_PATH));
    expect(health.statusCode).toBe(200);
    expect(health.isBase64Encoded).toBe(false);
    expect(JSON.parse(health.body)).toEqual({ status: "ok", version: "v-smoke" });

    const login = await invoke(v2Event(AUTH_LOGIN_PATH));
    expect(login.statusCode).toBe(302);
    expect(login.headers["location"]).toBe("https://sso.test/authorize");
    expect(login.cookies?.length).toBe(1);
    expect(Object.keys(login.headers).map((k) => k.toLowerCase())).not.toContain("set-cookie");
    const loginCookie = cookiePair(login.cookies?.[0] ?? "");

    const callback = await invoke(
      v2Event(AUTH_CALLBACK_PATH, {
        rawQueryString: "code=good&state=st",
        cookies: [loginCookie],
      }),
    );
    expect(callback.statusCode).toBe(302);
    expect(callback.headers["location"]).toBe(`${webUrl}/`);
    expect(callback.cookies?.length).toBe(2);
    expect(Object.keys(callback.headers).map((k) => k.toLowerCase())).not.toContain("set-cookie");
    const sessionCookie = cookiePair(
      callback.cookies?.find((c) => c.startsWith("__Host-yomawari_session=")) ?? "",
    );

    const me = await invoke(v2Event(AUTH_ME_PATH, { cookies: [sessionCookie] }));
    expect(me.statusCode).toBe(200);
    const meBody = JSON.parse(me.body) as AuthMeResponse;
    expect(meBody.session?.characterId).toBe(90000001);

    const settingsPayload = {
      intelChannels: ["delve.intel"],
      watchRange: 4,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
    };

    const unauthSettings = await invoke(
      v2Event(settingsPath(90000001), {
        method: "PUT",
        headers: { origin: webUrl, "content-type": "application/json" },
        body: "{not json",
      }),
    );
    expect(unauthSettings.statusCode).toBe(401);

    const crossOriginSettings = await invoke(
      v2Event(settingsPath(90000001), {
        method: "PUT",
        cookies: [sessionCookie],
        headers: { origin: "https://evil.test", "content-type": "application/json" },
        body: JSON.stringify(settingsPayload),
      }),
    );
    expect(crossOriginSettings.statusCode).toBe(403);

    const updated = await invoke(
      v2Event(settingsPath(90000001), {
        method: "PUT",
        cookies: [sessionCookie],
        headers: { origin: webUrl, "content-type": "application/json" },
        body: Buffer.from(JSON.stringify(settingsPayload), "utf-8").toString("base64"),
        isBase64Encoded: true,
      }),
    );
    expect(updated.statusCode).toBe(200);
    expect(JSON.parse(updated.body)).toEqual(settingsPayload);

    const logout = await invoke(
      v2Event(AUTH_LOGOUT_PATH, {
        method: "DELETE",
        cookies: [sessionCookie],
        headers: { origin: webUrl },
      }),
    );
    expect(logout.statusCode).toBe(204);
    expect(logout.body).toBe("");
    expect(logout.cookies?.some((c) => c.startsWith("__Host-yomawari_session=; Max-Age=0"))).toBe(
      true,
    );
  });
});
