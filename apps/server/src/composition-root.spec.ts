import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_RECENT_KILLS_PATH, ACTIVITY_SYSTEMS_PATH } from "@yomawari/shared/activity";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
} from "@yomawari/shared/auth";
import { DIPLOMACY_SOVEREIGNTY_PATH } from "@yomawari/shared/diplomacy";
import { locationPath } from "@yomawari/shared/location";
import { gameWaypointPath } from "@yomawari/shared/game-client";
import { GAME_CLIENT_TOKEN, type GameClient } from "./application/game-client/game-client.port";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { INGEST_EVENTS_PATH } from "@yomawari/shared/ingest";
import { INTEL_REPORTS_PATH } from "@yomawari/shared/intel";
import { jumpBridgesPath } from "@yomawari/shared/jump-bridges";
import { LOCAL_ANALYZE_PATH } from "@yomawari/shared/local";
import { neighborhoodPath, SYSTEM_SEARCH_PATH } from "@yomawari/shared/map";
import { settingsPath } from "@yomawari/shared/settings";
import { THREAT_GANGS_PATH } from "@yomawari/shared/threat";
import {
  ACTIVITY_SOURCE_TOKEN,
  type ActivitySource,
} from "./application/activity/activity-source.port";
import { ENTITY_NAME_SOURCE_TOKEN } from "./application/activity/entity-name-source.port";
import { SHIP_GROUP_SOURCE_TOKEN } from "./application/activity/ship-group-source.port";
import {
  KILLMAIL_SOURCE_TOKEN,
  type KillmailSource,
} from "./application/activity/killmail-source.port";
import { createKillmail } from "./domain/activity/killmail.entity";
import { createSystemActivity } from "./domain/activity/system-activity.value";
import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "./application/cartography/jump-bridge-set-repository.port";
import { MemoryJumpBridgeSetRepository } from "./infrastructure/cartography/jump-bridge/memory-jump-bridge-set.repository";
import { SqliteJumpBridgeSetRepository } from "./infrastructure/cartography/jump-bridge/sqlite-jump-bridge-set.repository";
import { loadStarMap } from "./infrastructure/cartography/star-map.loader";
import {
  createApp,
  createAppFromContainer,
  createContainer,
  ESI_SCOPES,
  type AppAuth,
} from "./composition-root";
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
import { createContactList } from "./domain/diplomacy/contact-list.entity";
import { createSovereignty } from "./domain/diplomacy/sovereignty.entity";
import type { EveSso } from "./application/identity/eve-sso.port";
import { SESSION_REPOSITORY_TOKEN } from "./application/identity/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "./application/identity/settings-repository.port";
import { MemorySessionRepository } from "./infrastructure/identity/session/memory-session.repository";
import { SqliteSessionRepository } from "./infrastructure/identity/session/sqlite-session.repository";
import { MemorySettingsRepository } from "./infrastructure/identity/settings/memory-settings.repository";
import { SqliteSettingsRepository } from "./infrastructure/identity/settings/sqlite-settings.repository";
import { openSqliteDatabase } from "./infrastructure/identity/sqlite-database.loader";
import { PILOT_SOURCE_TOKEN, type PilotSource } from "./application/pilot/pilot-source.port";
import { createCombatRecord } from "./domain/pilot/combat-record.value";
import { createPilotProfile } from "./domain/pilot/pilot-profile.entity";
import { toCharacterId } from "./shared-kernel/character-id.value";
import { toSystemId } from "./shared-kernel/system-id.value";
import { ownerIdForCharacter } from "./shared-kernel/owner-id.value";
import { CHARACTER_NAME_SOURCE_TOKEN } from "./application/intel/character-name-source.port";
import { INTEL_DIRECTORY_TOKEN } from "./application/intel/intel-directory.port";
import { SPEAKER_REPORT_REPOSITORY_TOKEN } from "./application/intel/speaker-report-repository.port";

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
  const app = createApp(starMap, auth(false));

  it("serves the health check", async () => {
    const response = await app.request(HEALTH_PATH);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("serves the neighbourhood of a system from the star map", async () => {
    const response = await app.request(`${neighborhoodPath(30000142)}?jumps=1`);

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
    const bad = await app.request(`${neighborhoodPath(30000142)}?jumps=99`);
    const unknown = await app.request(neighborhoodPath(30000001));

    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({
      error: { code: "badRequest", message: "jumps must be a whole number from 0 to 10" },
    });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ error: { code: "notFound" } });
  });

  it("serves the system name search from the star map", async () => {
    const found = await app.request(`${SYSTEM_SEARCH_PATH}?name=JI`);
    const tooShort = await app.request(`${SYSTEM_SEARCH_PATH}?name=J`);

    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({
      systems: [{ id: 30000142, name: "Jita", securityStatus: 0.945913, securityBand: "high" }],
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
    expect(await me.json()).toEqual({
      character: { id: 90000001, name: "Test Pilot" },
      loginAvailable: true,
    });

    const logout = await app.request(AUTH_LOGOUT_PATH, {
      method: "DELETE",
      headers: { Cookie: `yomawari_session=${secret}`, Origin: WEB },
    });
    expect(logout.status).toBe(200);
    expect(cookies(logout)).toEqual({ yomawari_session: "" });
    const after = await app.request(AUTH_ME_PATH, {
      headers: { Cookie: `yomawari_session=${secret}` },
    });
    expect(await after.json()).toEqual({ character: null, loginAvailable: true });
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
    const container = createContainer(starMap, { ...auth(true), sso: writing });
    container.register(GAME_CLIENT_TOKEN, {
      useValue: {
        setWaypoint,
        openInformation: () => Promise.reject(new Error("not used")),
        isOnline: () => Promise.reject(new Error("not used")),
      },
    });
    const app = createAppFromContainer(container, auth(true));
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

  it("takes intel lines from a logged-in browser and joins them into a report", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const config = auth(true);
    const container = createContainer(starMap, config, [{ id: 587, names: { en: "Rifter" } }]);
    // No request reaches ESI: it knows no name here.
    container.register(CHARACTER_NAME_SOURCE_TOKEN, {
      useValue: { resolveCharacters: () => Promise.resolve(new Map()) },
    });
    container.register(INTEL_DIRECTORY_TOKEN, {
      useValue: {
        knownTickers: () => new Map(),
        affiliationsOf: () => Promise.resolve(new Map()),
        resolveNames: () => Promise.resolve(new Map([[587, "Rifter"]])),
        resolveShipGroups: () => Promise.resolve(new Map([[587, 25]])),
      },
    });
    container.register(CONTACTS_SOURCE_TOKEN, {
      useValue: {
        fetchAffiliation: () => Promise.resolve({ corporationId: null, allianceId: null }),
        fetchContacts: () => Promise.resolve([]),
      },
    });
    const app = createAppFromContainer(container, config);
    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const session = `yomawari_session=${cookies(callback)["yomawari_session"] ?? ""}`;
    const send = (path: string, method: string, body: unknown, origin = WEB) =>
      app.request(path, {
        method,
        headers: { Cookie: session, Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    await send(settingsPath(90000001), "PUT", {
      intelChannels: ["Sample Intel"],
      watchRange: 2,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
    });
    // Made up.
    const event = (text: string) => ({
      kind: "chat",
      channel: "Sample Intel",
      timestamp: new Date().toISOString(),
      speaker: "Scout One",
      text,
      characterId: 90000001,
    });
    const events = [event("Jita +2"), event("Rifter nv")];

    const first = await send(INGEST_EVENTS_PATH, "POST", { events });
    const again = await send(INGEST_EVENTS_PATH, "POST", { events });

    expect(await first.json()).toEqual({ accepted: 2, duplicates: 0, ignored: 0 });
    expect(await again.json()).toEqual({ accepted: 0, duplicates: 2, ignored: 0 });
    const owner = ownerIdForCharacter(toCharacterId(90000001));
    const reports = container.resolve(SPEAKER_REPORT_REPOSITORY_TOKEN);
    expect(await reports.get(owner, "Sample Intel", "Scout One")).toMatchObject({
      systemId: toSystemId(30000142),
      status: "notVisible",
      shipTypeIds: [587],
      count: 2,
    });
    const read = await app.request(INTEL_REPORTS_PATH, { headers: { Cookie: session } });
    const body = await read.text();
    expect(JSON.parse(body)).toMatchObject({
      reports: [{ systemId: 30000142, count: 2, ships: [{ shipName: "Rifter", shipGroupId: 25 }] }],
    });
    // Neither who said it nor what was written.
    expect(body).not.toMatch(/Scout|Jita/);
    expect((await app.request(INTEL_REPORTS_PATH)).status).toBe(401);
    expect((await send(INGEST_EVENTS_PATH, "POST", { events }, "http://evil.test")).status).toBe(
      403,
    );
    expect(log.mock.calls.flat().join(" ")).not.toContain("Rifter");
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
          from: { id: 30000142, name: "Jita", securityStatus: 0.945913, securityBand: "high" },
          to: {
            id: 30000145,
            name: "Niyabainen",
            securityStatus: 0.947663,
            securityBand: "high",
          },
        },
      ],
    });

    const reloaded = await app.request(jumpBridgesPath(90000001), { headers: sessionHeader });
    expect(reloaded.status).toBe(200);
    expect(await reloaded.json()).toEqual({
      bridges: [
        {
          from: { id: 30000142, name: "Jita", securityStatus: 0.945913, securityBand: "high" },
          to: {
            id: 30000145,
            name: "Niyabainen",
            securityStatus: 0.947663,
            securityBand: "high",
          },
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

    // jumpBridges=false and unauthenticated requests do not include the user's Ansiblex.
    const disabledMap = await app.request(
      `${neighborhoodPath(30000142)}?jumps=1&jumpBridges=false`,
      { headers: sessionHeader },
    );
    expect(
      ((await disabledMap.json()) as { systems: { id: number }[] }).systems.map((s) => s.id),
    ).toEqual([30000142, 30000144]);
    const anonMap = await app.request(`${neighborhoodPath(30000142)}?jumps=1`);
    expect(
      ((await anonMap.json()) as { systems: { id: number }[] }).systems.map((s) => s.id),
    ).toEqual([30000142, 30000144]);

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
    expect(await me.json()).toEqual({ character: null, loginAvailable: false });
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
      const container = createContainer(starMap, sqliteAuth);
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
            from: { id: 30000142, name: "Jita", securityStatus: 0.945913, securityBand: "high" },
            to: {
              id: 30000145,
              name: "Niyabainen",
              securityStatus: 0.947663,
              securityBand: "high",
            },
          },
        ],
      });
    } finally {
      db.close();
    }
  });

  it("switches between Memory and SQLite registries on the same composition root", () => {
    const memoryContainer = createContainer(starMap, auth(false));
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
      const container = createContainer(starMap, {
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
    const container = createContainer(starMap, {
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
      Promise.resolve([
        createContactList("character", [
          { targetKind: "alliance", targetId: 99000002, standing: -10 },
        ]),
      ]),
  };

  function sessionCookieFrom(response: Response): string {
    return (
      response.headers
        .getSetCookie()
        .map((line) => line.split(";")[0] ?? "")
        .find((pair) => pair.startsWith("yomawari_session=")) ?? ""
    );
  }

  it("serves neutral sovereignty when unauthenticated, personalized standings when logged in, and evicts tokens on logout", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const container = createContainer(starMap, diplomacyAuth);
    container.register(SOVEREIGNTY_SOURCE_TOKEN, { useValue: stubSovereignty });
    container.register(CONTACTS_SOURCE_TOKEN, { useValue: stubContacts });
    const app = createAppFromContainer(container, diplomacyAuth);

    const anonymous = await app.request(DIPLOMACY_SOVEREIGNTY_PATH);
    expect(anonymous.status).toBe(200);
    expect(anonymous.headers.get("cache-control")).toBe("no-store");
    expect(await anonymous.json()).toEqual({
      systems: [
        { systemId: 30001000, relation: "neutral" },
        { systemId: 30002000, relation: "neutral" },
        { systemId: 30004759, relation: "neutral" },
      ],
      personalized: false,
    });

    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const sessionCookie = sessionCookieFrom(callback);
    expect(sessionCookie).not.toBe("");

    const authed = await app.request(DIPLOMACY_SOVEREIGNTY_PATH, {
      headers: { Cookie: sessionCookie },
    });
    expect(authed.status).toBe(200);
    expect(authed.headers.get("cache-control")).toBe("no-store");
    expect(await authed.json()).toEqual({
      systems: [
        { systemId: 30001000, relation: "friendly" },
        { systemId: 30002000, relation: "neutral" },
        { systemId: 30004759, relation: "hostile" },
      ],
      personalized: true,
    });

    // Logging out deletes the session and evicts the cached ESI access token.
    const logout = await app.request(AUTH_LOGOUT_PATH, {
      method: "DELETE",
      headers: { Cookie: sessionCookie, Origin: WEB },
    });
    expect(logout.status).toBe(200);

    const afterLogout = await app.request(DIPLOMACY_SOVEREIGNTY_PATH, {
      headers: { Cookie: sessionCookie },
    });
    expect(afterLogout.status).toBe(200);
    expect(afterLogout.headers.get("cache-control")).toBe("no-store");
    expect(afterLogout.headers.getSetCookie().join(";")).toContain("yomawari_session=;");
    expect(await afterLogout.json()).toEqual({
      systems: [
        { systemId: 30001000, relation: "neutral" },
        { systemId: 30002000, relation: "neutral" },
        { systemId: 30004759, relation: "neutral" },
      ],
      personalized: false,
    });
  });

  it("serves the location API: 401 when logged out, scopeMissing without the location scope", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const app = createApp(starMap, diplomacyAuth);

    expect((await app.request(locationPath(90000001))).status).toBe(401);

    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const authed = await app.request(locationPath(90000001), {
      headers: { Cookie: sessionCookieFrom(callback) },
    });
    expect(authed.status).toBe(200);
    expect(await authed.json()).toEqual({ status: "scopeMissing" });
  });

  it("returns 503 unavailable with Cache-Control: no-store when upstream sovereignty fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const container = createContainer(starMap, diplomacyAuth);
    container.register(SOVEREIGNTY_SOURCE_TOKEN, {
      useValue: { fetchSovereigntyMap: () => Promise.reject(new Error("ESI answered 503")) },
    });
    container.register(CONTACTS_SOURCE_TOKEN, { useValue: stubContacts });
    const app = createAppFromContainer(container, diplomacyAuth);

    const response = await app.request(DIPLOMACY_SOVEREIGNTY_PATH);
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
  it("serves merged ESI activity and recent kills sorted by systemId ascending", async () => {
    const now = new Date();
    const tenMinutesAgo = new Date(now.getTime() - 10 * 60 * 1000);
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
    const stubKillmails: KillmailSource = {
      blockedUntil: () => null,
      historySince: () => null,
      fetchRecentKills: () =>
        Promise.resolve([
          createKillmail({
            id: 5001,
            occurredAt: tenMinutesAgo,
            systemId: 30000145,
            victim: {
              characterId: 90000001,
              corporationId: 98000001,
              allianceId: null,
              shipTypeId: 603,
              shipGroupId: 25,
            },
            attackers: [],
            totalValue: 1_000_000,
          }),
          createKillmail({
            id: 5002,
            occurredAt: tenMinutesAgo,
            systemId: 30000144,
            victim: {
              characterId: null,
              corporationId: null,
              allianceId: null,
              shipTypeId: null,
              shipGroupId: null,
            },
            attackers: [],
            totalValue: 500_000,
          }),
        ]),
    };

    const container = createContainer(starMap, auth(false));
    container.register(ACTIVITY_SOURCE_TOKEN, { useValue: stubActivity });
    container.register(KILLMAIL_SOURCE_TOKEN, { useValue: stubKillmails });
    const app = createAppFromContainer(container, auth(false));

    const response = await app.request(ACTIVITY_SYSTEMS_PATH);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { systems: unknown[]; observedAt: string };
    expect(body.systems).toEqual([
      {
        systemId: 30000142,
        shipJumps: 900,
        shipKills: 0,
        podKills: 0,
        npcKills: 5,
        recentKills: 0,
      },
      {
        systemId: 30000144,
        shipJumps: 0,
        shipKills: 0,
        podKills: 0,
        npcKills: 0,
        recentKills: 1,
      },
      {
        systemId: 30000145,
        shipJumps: 40,
        shipKills: 2,
        podKills: 1,
        npcKills: 15,
        recentKills: 1,
      },
    ]);
    expect(Number.isFinite(Date.parse(body.observedAt))).toBe(true);
  });

  it("still returns ESI stats when the recent killmail source fails, and returns 503 when ESI fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const now = new Date();
    const container = createContainer(starMap, auth(false));
    container.register(ACTIVITY_SOURCE_TOKEN, {
      useValue: {
        fetchSystemActivity: () =>
          Promise.resolve([
            createSystemActivity({
              systemId: 30000142,
              shipJumps: 100,
              shipKills: 1,
              podKills: 0,
              npcKills: 2,
              observedAt: now,
            }),
          ]),
      },
    });
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: {
        blockedUntil: () => null,
        historySince: () => null,
        fetchRecentKills: () => Promise.reject(new Error("zKillboard answered 503")),
      },
    });
    const app = createAppFromContainer(container, auth(false));

    const degraded = await app.request(ACTIVITY_SYSTEMS_PATH);
    expect(degraded.status).toBe(200);
    const degradedBody = (await degraded.json()) as { systems: unknown[] };
    expect(degradedBody.systems).toEqual([
      {
        systemId: 30000142,
        shipJumps: 100,
        shipKills: 1,
        podKills: 0,
        npcKills: 2,
        recentKills: 0,
      },
    ]);

    const failingContainer = createContainer(starMap, auth(false));
    failingContainer.register(ACTIVITY_SOURCE_TOKEN, {
      useValue: {
        fetchSystemActivity: () => Promise.reject(new Error("ESI answered 503")),
      },
    });
    failingContainer.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: {
        fetchRecentKills: () => Promise.resolve([]),
        blockedUntil: () => null,
        historySince: () => null,
      },
    });
    const failingApp = createAppFromContainer(failingContainer, auth(false));

    const unavailable = await failingApp.request(ACTIVITY_SYSTEMS_PATH);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({
      error: {
        code: "unavailable",
        message: "System activity data is temporarily unavailable",
      },
    });
  });
});

describe("createApp recent kills", () => {
  it("serves the recent kills of the killmail source with names", async () => {
    const occurredAt = new Date(Date.now() - 60_000);
    const nobody = {
      characterId: null,
      corporationId: null,
      allianceId: null,
      shipTypeId: null,
      shipGroupId: null,
    };
    const container = createContainer(starMap, auth(false));
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: {
        blockedUntil: () => null,
        historySince: () => null,
        fetchRecentKills: () =>
          Promise.resolve([
            createKillmail({
              id: 5001,
              occurredAt,
              systemId: 30000145,
              victim: { ...nobody, shipTypeId: 603 },
              attackers: [{ ...nobody, characterId: 91000002 }],
              totalValue: 1000,
            }),
          ]),
      },
    });
    container.register(ENTITY_NAME_SOURCE_TOKEN, {
      useValue: { resolveNames: () => Promise.resolve(new Map([[603, "Merlin"]])) },
    });
    container.register(SHIP_GROUP_SOURCE_TOKEN, {
      useValue: { resolveShipGroups: () => Promise.resolve(new Map([[603, 25]])) },
    });
    const app = createAppFromContainer(container, auth(false));

    const response = await app.request(ACTIVITY_RECENT_KILLS_PATH);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      kills: [
        { killmailId: 5001, systemId: 30000145, victimShipGroupId: 25, victimShipName: "Merlin" },
      ],
    });
  });
});

describe("createApp local", () => {
  const localSso: EveSso = {
    startLogin: () => ({ url: "https://sso.test/authorize", state: "st", codeVerifier: "ver" }),
    exchangeCode: (code, verifier) =>
      code === "good" && verifier === "ver"
        ? Promise.resolve({
            characterId: toCharacterId(90000001),
            characterName: "Test Pilot",
            scopes: [ESI_SCOPE_CHAR_CONTACTS],
            refreshToken: "refresh-local",
          })
        : Promise.reject(new Error("invalid_grant")),
    refresh: (refreshToken) =>
      refreshToken === "refresh-local"
        ? Promise.resolve({
            characterId: toCharacterId(90000001),
            accessToken: "access-local",
            expiresAt: new Date(Date.now() + 20 * 60 * 1000),
            scopes: [ESI_SCOPE_CHAR_CONTACTS],
            refreshToken: "refresh-local",
          })
        : Promise.reject(new Error("invalid_grant")),
    revoke: () => Promise.resolve(),
  };

  const localAuth: AppAuth = {
    registerStorage: registerMemoryStorage,
    sso: localSso,
    webUrl: `${WEB}/`,
    secureCookies: false,
  };

  const stubPilotSource: PilotSource = {
    resolveCharacterIds: (names) => {
      const known = new Map([
        ["ally hunter", { id: toCharacterId(90000010), name: "Ally Hunter" }],
        ["red pilot", { id: toCharacterId(90000020), name: "Red Pilot" }],
        ["rookie miner", { id: toCharacterId(90000030), name: "Rookie Miner" }],
      ]);
      const result = new Map<string, { id: ReturnType<typeof toCharacterId>; name: string }>();
      for (const name of names) {
        const found = known.get(name.toLowerCase());
        if (found !== undefined) result.set(name.toLowerCase(), found);
      }
      return Promise.resolve(result);
    },
    fetchPilotProfile: (characterId) => {
      if (characterId === toCharacterId(90000010)) {
        return Promise.resolve(
          createPilotProfile({
            characterId,
            name: "Ally Hunter",
            corporationId: 98_000_001, // viewer's own corp
            allianceId: 99_000_001,
            birthday: new Date("2020-01-01T00:00:00Z"),
            securityStatus: -4.5,
          }),
        );
      }
      if (characterId === toCharacterId(90000020)) {
        return Promise.resolve(
          createPilotProfile({
            characterId,
            name: "Red Pilot",
            corporationId: 98_000_002,
            allianceId: 99_000_002,
            birthday: new Date("2020-01-01T00:00:00Z"),
            securityStatus: 1.0,
          }),
        );
      }
      if (characterId === toCharacterId(90000030)) {
        return Promise.resolve(
          createPilotProfile({
            characterId,
            name: "Rookie Miner",
            corporationId: 1_000_167,
            allianceId: null,
            birthday: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
            securityStatus: 0.5,
          }),
        );
      }
      return Promise.resolve(null);
    },
    fetchCombatRecord: (characterId) => {
      if (characterId === toCharacterId(90000010)) {
        return Promise.resolve(
          createCombatRecord({ kills: 200, losses: 10, recentKillCount72h: 2 }),
        );
      }
      if (characterId === toCharacterId(90000020)) {
        return Promise.resolve(createCombatRecord({ kills: 5, losses: 20, recentKillCount72h: 0 }));
      }
      if (characterId === toCharacterId(90000030)) {
        return Promise.resolve(createCombatRecord({ kills: 0, losses: 5, recentKillCount72h: 0 }));
      }
      return Promise.resolve(null);
    },
  };

  const stubContacts: ContactsSource = {
    fetchAffiliation: () => Promise.resolve({ corporationId: 98_000_001, allianceId: 99_000_001 }),
    fetchContacts: () =>
      Promise.resolve([
        createContactList("character", [
          { targetKind: "alliance", targetId: 99_000_002, standing: -10 },
        ]),
      ]),
  };

  function sessionCookieFrom(response: Response): string {
    return (
      response.headers
        .getSetCookie()
        .map((line) => line.split(";")[0] ?? "")
        .find((pair) => pair.startsWith("yomawari_session=")) ?? ""
    );
  }

  it("analyzes pasted local unauthenticated and personalized when logged in, and enforces origin/validation", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const container = createContainer(starMap, localAuth);
    container.register(PILOT_SOURCE_TOKEN, { useValue: stubPilotSource });
    container.register(CONTACTS_SOURCE_TOKEN, { useValue: stubContacts });
    container.register(KILLMAIL_SOURCE_TOKEN, {
      useValue: {
        fetchRecentKills: () => Promise.resolve([]),
        blockedUntil: () => null,
        historySince: () => null,
      },
    });
    const app = createAppFromContainer(container, localAuth);

    // Unauthenticated: Ally Hunter looks like a neutral hunter -> verdict leave, personalized false.
    const anonRes = await app.request(LOCAL_ANALYZE_PATH, {
      method: "POST",
      headers: { Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Ally Hunter\nRookie Miner" }),
    });
    expect(anonRes.status).toBe(200);
    expect(anonRes.headers.get("cache-control")).toBe("no-store");
    const anonBody = (await anonRes.json()) as {
      verdict: string;
      reasons: string[];
      personalized: boolean;
      pilots: { name: string; relation: string; classification: string }[];
    };
    expect(anonBody.verdict).toBe("leave");
    expect(anonBody.reasons).toEqual(["hunterPresent"]);
    expect(anonBody.personalized).toBe(false);
    expect(anonBody.pilots.map((p) => [p.name, p.relation, p.classification])).toEqual([
      ["Ally Hunter", "neutral", "hunter"],
      ["Rookie Miner", "neutral", "prey"],
    ]);

    // Log in: Ally Hunter is now friendly (same corp), so Ally Hunter + Rookie Miner -> safe!
    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const sessionCookie = sessionCookieFrom(callback);

    const safeRes = await app.request(LOCAL_ANALYZE_PATH, {
      method: "POST",
      headers: { Cookie: sessionCookie, Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Ally Hunter\nRookie Miner" }),
    });
    expect(safeRes.status).toBe(200);
    const safeBody = (await safeRes.json()) as {
      verdict: string;
      personalized: boolean;
      pilots: { name: string; relation: string; classification: string }[];
    };
    expect(safeBody.verdict).toBe("safe");
    expect(safeBody.personalized).toBe(true);
    expect(safeBody.pilots.map((p) => [p.name, p.relation, p.classification])).toEqual([
      ["Rookie Miner", "neutral", "prey"],
      ["Ally Hunter", "friendly", "hunter"],
    ]);

    // Adding Red Pilot (hostile alliance) + unresolved pilot -> leave with hostilePresent & hunterPresent.
    const hostileRes = await app.request(LOCAL_ANALYZE_PATH, {
      method: "POST",
      headers: { Cookie: sessionCookie, Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Red Pilot\nGhost Pilot" }),
    });
    expect(hostileRes.status).toBe(200);
    const hostileBody = (await hostileRes.json()) as {
      verdict: string;
      reasons: string[];
      pilots: {
        name: string;
        characterId: number | null;
        relation: string;
        classification: string;
      }[];
    };
    expect(hostileBody.verdict).toBe("leave");
    expect(hostileBody.reasons).toEqual(["hostilePresent", "hunterPresent"]);
    expect(
      hostileBody.pilots.map((p) => [p.name, p.characterId, p.relation, p.classification]),
    ).toEqual([
      ["Red Pilot", 90000020, "hostile", "hunter"],
      ["Ghost Pilot", null, "neutral", "unknown"],
    ]);

    // Invalid body -> 400; cross-origin POST -> 403.
    const badRes = await app.request(LOCAL_ANALYZE_PATH, {
      method: "POST",
      headers: { Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(badRes.status).toBe(400);

    const crossOrigin = await app.request(LOCAL_ANALYZE_PATH, {
      method: "POST",
      headers: { Origin: "http://evil.test", "Content-Type": "application/json" },
      body: JSON.stringify({ text: "" }),
    });
    expect(crossOrigin.status).toBe(403);
  });
});

describe("createApp threats & local gang matching", () => {
  it("detects active gangs on GET /api/threats/gangs and flags gang members in POST /api/local/analyze", async () => {
    const recent = new Date(Date.now() - 15 * 60 * 1000);
    const stubKills: KillmailSource = {
      blockedUntil: () => null,
      historySince: () => null,
      fetchRecentKills: () =>
        Promise.resolve([
          createKillmail({
            id: 9001,
            occurredAt: recent,
            systemId: 30000142, // Jita
            victim: {
              characterId: 90009999,
              corporationId: 98_000_099,
              allianceId: null,
              shipTypeId: 603,
              shipGroupId: 25,
            },
            attackers: [
              {
                characterId: 90000101,
                corporationId: 98_000_010,
                allianceId: null,
                shipTypeId: 22456,
                shipGroupId: 541, // Interdictor
              },
              {
                characterId: 90000102,
                corporationId: 98_000_010,
                allianceId: null,
                shipTypeId: 12017,
                shipGroupId: 894, // Heavy Interdiction Cruiser
              },
              {
                characterId: 90000103,
                corporationId: 98_000_010,
                allianceId: null,
                shipTypeId: 22428,
                shipGroupId: 898, // Black Ops
              },
            ],
            totalValue: 50_000_000,
          }),
        ]),
    };

    const stubPilots: PilotSource = {
      resolveCharacterIds: () =>
        Promise.resolve(
          new Map([["gang scout", { id: toCharacterId(90000101), name: "Gang Scout" }]]),
        ),
      fetchPilotProfile: (characterId) =>
        Promise.resolve(
          createPilotProfile({
            characterId,
            name: "Gang Scout",
            corporationId: 1_000_167,
            allianceId: null,
            birthday: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), // looks like prey alone
            securityStatus: 0.5,
          }),
        ),
      fetchCombatRecord: () =>
        Promise.resolve(createCombatRecord({ kills: 0, losses: 3, recentKillCount72h: 0 })),
    };

    const container = createContainer(starMap, auth(false));
    container.register(KILLMAIL_SOURCE_TOKEN, { useValue: stubKills });
    container.register(PILOT_SOURCE_TOKEN, { useValue: stubPilots });
    const app = createAppFromContainer(container, auth(false));

    const gangsRes = await app.request(THREAT_GANGS_PATH);
    expect(gangsRes.status).toBe(200);
    const gangsBody = (await gangsRes.json()) as {
      gangs: {
        id: string;
        memberCount: number;
        memberIds: number[];
        lastSystemId: number;
        lastSystemName: string | null;
        capabilities: string[];
        confidence: number;
      }[];
      observedAt: string;
    };
    expect(gangsBody.gangs).toHaveLength(1);
    expect(gangsBody.gangs[0]).toMatchObject({
      id: "gang-90000101",
      memberCount: 3,
      memberIds: [90000101, 90000102, 90000103],
      lastSystemId: 30000142,
      lastSystemName: "Jita",
      capabilities: ["interdictor", "heavyInterdictor", "blackOps"],
    });
    expect(gangsBody.gangs[0]?.confidence).toBeGreaterThan(0.8);

    // Pasting "Gang Scout" (who looks like prey on individual stats) triggers verdict: leave
    // because they belong to the active gang!
    const localRes = await app.request(LOCAL_ANALYZE_PATH, {
      method: "POST",
      headers: { Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Gang Scout" }),
    });
    expect(localRes.status).toBe(200);
    const localBody = (await localRes.json()) as {
      verdict: string;
      reasons: string[];
      gangs: {
        gangId: string;
        memberCount: number;
        matchedNames: string[];
        lastSystemId: number;
        lastSystemName: string | null;
        capabilities: string[];
      }[];
    };
    expect(localBody.verdict).toBe("leave");
    expect(localBody.reasons).toEqual(["gangMemberPresent"]);
    expect(localBody.gangs).toHaveLength(1);
    expect(localBody.gangs[0]).toMatchObject({
      gangId: "gang-90000101",
      memberCount: 3,
      matchedNames: ["Gang Scout"],
      lastSystemId: 30000142,
      lastSystemName: "Jita",
      capabilities: ["interdictor", "heavyInterdictor", "blackOps"],
    });
  });

  it("uses a character's intel in their own gangs only", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    // A login with a token for ESI, which reading the contacts (and so using intel) needs.
    const config: AppAuth = {
      ...auth(true),
      sso: {
        ...sso,
        exchangeCode: async (code, verifier) => ({
          ...(await sso.exchangeCode(code, verifier)),
          refreshToken: "refresh-gang",
        }),
        refresh: () =>
          Promise.resolve({
            characterId: toCharacterId(90000001),
            accessToken: "access-gang",
            expiresAt: new Date(Date.now() + 20 * 60 * 1000),
            scopes: [],
            refreshToken: "refresh-gang",
          }),
      },
    };
    const container = createContainer(starMap, config);
    const noKills: KillmailSource = {
      blockedUntil: () => null,
      historySince: () => null,
      fetchRecentKills: () => Promise.resolve([]),
    };
    container.register(KILLMAIL_SOURCE_TOKEN, { useValue: noKills });
    // Made up. No request reaches ESI.
    const named = ["Sample Alpha", "Sample Bravo", "Sample Carol"].map((name, index) => ({
      id: toCharacterId(90000201 + index),
      name,
    }));
    container.register(CHARACTER_NAME_SOURCE_TOKEN, {
      useValue: {
        resolveCharacters: () =>
          Promise.resolve(new Map(named.map((pilot) => [pilot.name.toLowerCase(), pilot]))),
      },
    });
    container.register(INTEL_DIRECTORY_TOKEN, {
      useValue: {
        knownTickers: () => new Map(),
        affiliationsOf: () =>
          Promise.resolve(
            new Map(named.map(({ id }) => [id, { corporationId: 98_000_010, allianceId: null }])),
          ),
        resolveNames: () => Promise.resolve(new Map()),
        resolveShipGroups: () => Promise.resolve(new Map()),
      },
    });
    container.register(CONTACTS_SOURCE_TOKEN, {
      useValue: {
        fetchAffiliation: () => Promise.resolve({ corporationId: null, allianceId: null }),
        fetchContacts: () => Promise.resolve([]),
      },
    });
    const app = createAppFromContainer(container, config);
    const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=good&state=st`, {
      headers: { Cookie: "yomawari_login=st.ver" },
    });
    const session =
      callback.headers
        .getSetCookie()
        .map((line) => line.split(";")[0] ?? "")
        .find((pair) => pair.startsWith("yomawari_session=")) ?? "";
    const send = (path: string, method: string, body: unknown) =>
      app.request(path, {
        method,
        headers: { Cookie: session, Origin: WEB, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    await send(settingsPath(90000001), "PUT", {
      intelChannels: ["Sample Intel"],
      watchRange: 2,
      locale: "en",
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
    });
    await send(INGEST_EVENTS_PATH, "POST", {
      events: [
        {
          kind: "chat",
          channel: "Sample Intel",
          timestamp: new Date().toISOString(),
          speaker: "Scout One",
          text: `Jita  ${named.map(({ name }) => name).join("  ")}`,
          characterId: 90000001,
        },
      ],
    });
    // The same three, held as the gangs of the sender only.
    const gangsFor = async (headers: Record<string, string>) =>
      (await (await app.request(THREAT_GANGS_PATH, { headers })).json()) as {
        gangs: { memberIds: number[]; lastSource: string }[];
      };

    expect((await gangsFor({ Cookie: session })).gangs).toMatchObject([
      { memberIds: [90000201, 90000202, 90000203], lastSource: "intel" },
    ]);
    expect((await gangsFor({})).gangs).toEqual([]);
    expect((await gangsFor({ Cookie: "yomawari_session=someone-else" })).gangs).toEqual([]);
  });
});
