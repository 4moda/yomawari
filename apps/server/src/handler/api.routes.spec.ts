import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  ACTIVITY_RECENT_KILLS_PATH,
  ACTIVITY_SYSTEM_KILLS_PATH,
  ACTIVITY_SYSTEMS_PATH,
} from "@yomawari/shared/activity";
import { apiError } from "@yomawari/shared/api-error";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
} from "@yomawari/shared/auth";
import { DIPLOMACY_HOLDER_PATH, DIPLOMACY_SOVEREIGNTY_PATH } from "@yomawari/shared/diplomacy";
import {
  GAME_INFORMATION_PATH,
  GAME_ONLINE_PATH,
  GAME_WAYPOINT_PATH,
} from "@yomawari/shared/game-client";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { INGEST_EVENTS_PATH, INGEST_MAX_BODY_BYTES } from "@yomawari/shared/ingest";
import { INTEL_REPORTS_PATH } from "@yomawari/shared/intel";
import { JUMP_BRIDGES_PATH } from "@yomawari/shared/jump-bridges";
import { LOCAL_ANALYZE_PATH } from "@yomawari/shared/local";
import { LOCATION_PATH } from "@yomawari/shared/location";
import {
  NEIGHBORHOOD_PATH,
  SYSTEM_SEARCH_PATH,
  type NeighborhoodResponse,
} from "@yomawari/shared/map";
import { SETTINGS_PATH } from "@yomawari/shared/settings";
import { THREAT_GANGS_PATH } from "@yomawari/shared/threat";
import type { MapController } from "../presentation/cartography/map.controller";
import type { SystemController } from "../presentation/cartography/system.controller";
import { HealthController } from "../presentation/health/health.controller";
import type { AuthController } from "../presentation/identity/auth.controller";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { createApiRoutes, type ApiControllers, type ApiRoute } from "./api.routes";
import { createHttpHandler } from "./http.handler";

/** Knows system 7 only; a system that is not a number is a bad request, "500" fails. */
const map: Pick<MapController, "neighborhood"> = {
  neighborhood: ({ system }, characterId) => {
    if (system === undefined || !/^[0-9]+$/.test(system)) {
      return Promise.resolve(apiError("badRequest", "bad"));
    }
    if (system === "500") return Promise.resolve(apiError("internal", "failed"));
    if (system !== "7") return Promise.resolve(apiError("notFound", "unknown"));
    const body: NeighborhoodResponse = {
      start: 7,
      box: { width: 1000, height: 1000 },
      systems: [],
      connections: characterId !== undefined ? [{ from: 7, to: 8, kind: "jumpBridge" }] : [],
      sdeBuildNumber: 1,
    };
    return Promise.resolve(body);
  },
};
/** Finds Jita for "ji"; any other name is a bad request. */
const system: Pick<SystemController, "search"> = {
  search: ({ name }) =>
    name === "ji"
      ? { systemMatches: [{ id: 1, name: "Jita", securityStatus: 0.9, securityBand: "high" }] }
      : apiError("badRequest", "bad"),
};
/** Logs in for the code "good" and knows the session secret "s1"; echoes the cookie values. */
const auth: ApiControllers["auth"] = {
  startLogin: () => ({ redirect: "https://sso.test/authorize", loginCookie: "st.ver" }),
  callback: (query, cookies) =>
    Promise.resolve(
      query["code"] === "good" && cookies.login === "st.ver"
        ? { redirect: "http://web.test/", session: { secret: "s1", maxAgeSeconds: 2592000 } }
        : { redirect: "http://web.test/?login=failed", session: null },
    ),
  me: (cookies) =>
    Promise.resolve({
      body: {
        loginAvailable: true,
        session:
          cookies.session === "s1"
            ? {
                characterId: 90000001,
                characterName: "Test Pilot",
                scopes: ["esi-characters.read_contacts.v1"],
                createdAt: "2026-12-08T12:00:00.000Z",
                expiresAt: "2027-01-07T12:00:00.000Z",
              }
            : null,
      },
      clearSession: cookies.session !== undefined && cookies.session !== "s1",
    }),
  logout: () => Promise.resolve(),
  authenticate: (cookies) =>
    Promise.resolve({
      characterId: cookies.session === "s1" ? toCharacterId(90000001) : null,
      clearSession: cookies.session !== undefined && cookies.session !== "s1",
    }),
  esiToken: (cookies) =>
    Promise.resolve({
      token:
        cookies.session === "s1"
          ? {
              characterId: toCharacterId(90000001),
              accessToken: "token-1",
              scopes: ["esi-characters.read_contacts.v1"],
            }
          : null,
      clearSession: cookies.session !== undefined && cookies.session !== "s1",
    }),
};
const unconfigured: Pick<AuthController, "startLogin" | "callback"> = {
  startLogin: () => apiError("unavailable", "SSO not configured"),
  callback: () => Promise.resolve(apiError("unavailable", "SSO not configured")),
};
/** Knows session "s1"; echoes valid update body, rejects "bad" with badRequest. */
const settings: ApiControllers["settings"] = {
  get: (cookies) =>
    Promise.resolve(
      cookies.session === "s1"
        ? {
            body: {
              intelChannels: [],
              watchRange: 2,
              locale: "en",
              reportMinutes: 10,
              alertJumps: 5,
              alertSound: true,
            },
            clearSession: false,
          }
        : {
            body: apiError("unauthorized", "Login required"),
            clearSession: cookies.session !== undefined,
          },
    ),
  update: (cookies, body) =>
    Promise.resolve(
      cookies.session !== "s1"
        ? {
            body: apiError("unauthorized", "Login required"),
            clearSession: cookies.session !== undefined,
          }
        : body === "bad"
          ? { body: apiError("badRequest", "invalid"), clearSession: false }
          : {
              body: {
                intelChannels: ["Delve Intel"],
                watchRange: 4,
                locale: "en",
                reportMinutes: 10,
                alertJumps: 5,
                alertSound: true,
              },
              clearSession: false,
            },
    ),
};

const jumpBridges: ApiControllers["jumpBridges"] = {
  get: () => Promise.resolve({ bridges: [] }),
  update: (_characterId, body) =>
    Promise.resolve(
      body === "bad"
        ? apiError("badRequest", "invalid")
        : {
            bridges: [{ from: 30000142, to: 30004759, kind: "jumpBridge" }],
          },
    ),
};

const diplomacy: ApiControllers["diplomacy"] = {
  holder: (query) =>
    Promise.resolve(
      query["systemId"] === undefined
        ? apiError("badRequest", "systemId must be a solar system id")
        : { holder: null },
    ),
  sovereignty: (token) =>
    Promise.resolve(
      token === null
        ? { systems: [{ systemId: 30004759, relation: "neutral" }], personalized: false }
        : { systems: [{ systemId: 30004759, relation: "friendly" }], personalized: true },
    ),
};

const activity: ApiControllers["activity"] = {
  recentKills: (_query, viewer) =>
    Promise.resolve({
      kills: [],
      records: [],
      recordsTruncated: false,
      since: "2026-12-08T11:45:00.000Z",
      truncated: false,
      personalized: viewer !== null,
      observedAt: "2026-12-08T12:00:00.000Z",
    }),
  systems: () =>
    Promise.resolve({
      systems: [
        {
          systemId: 30000142,
          shipJumps: 900,
          shipKills: 2,
          podKills: 1,
          npcKills: 15,
          recentKills: 1,
        },
      ],
      observedAt: "2026-12-08T12:00:00.000Z",
    }),
  kills: (query) =>
    Promise.resolve(
      query["systemId"] === undefined
        ? apiError("badRequest", "systemId must be a solar system id")
        : {
            systemId: Number(query["systemId"]),
            kills: [],
            missing: null,
            personalized: false,
            observedAt: "2026-12-08T12:00:00.000Z",
          },
    ),
};

const local: ApiControllers["local"] = {
  analyze: (body, token) =>
    Promise.resolve(
      body === "bad"
        ? apiError("badRequest", "invalid")
        : {
            verdict: "safe",
            reasons: [],
            pilots: [],
            gangs: [],
            personalized: token !== null,
            analyzedAt: "2026-12-08T12:00:00.000Z",
          },
    ),
};

const threat: ApiControllers["threat"] = {
  gangs: () =>
    Promise.resolve({
      gangs: [
        {
          id: "gang-1",
          memberCount: 3,
          memberIds: [1, 2, 3],
          lastSystemId: 30000142,
          lastSystemName: "Jita",
          lastSeenAt: "2026-12-08T11:30:00.000Z",
          lastSource: "killmail",
          capabilities: ["interdictor"],
          confidence: 0.75,
          sightings: [
            {
              systemId: 30000142,
              systemName: "Jita",
              observedAt: "2026-12-08T11:30:00.000Z",
              source: "killmail",
            },
          ],
        },
      ],
      observedAt: "2026-12-08T12:00:00.000Z",
    }),
};

/** In Jita with a token; without one, the scope is missing, or unavailable if the refresh failed. */
const location: ApiControllers["location"] = {
  current: ({ token, refreshFailed }) =>
    Promise.resolve(
      refreshFailed
        ? apiError("unavailable", "down")
        : token === null
          ? apiError("forbidden", "Location scope is missing", { reason: "scopeMissing" })
          : { systemId: 30000142 },
    ),
};

/** Echoes what it was given, so a spec sees what the route passed on. */
const gameClient: ApiControllers["gameClient"] = {
  online: ({ token }) => Promise.resolve({ online: token !== null }),
  waypoint: () => Promise.resolve({ status: "sent" }),
  information: (body) =>
    Promise.resolve(
      body === "missing-scope"
        ? apiError("forbidden", "Game client scope is missing", { reason: "scopeMissing" })
        : { status: "sent" },
    ),
};

const ingest: ApiControllers["ingest"] = {
  refuse: (cookies) =>
    Promise.resolve(
      cookies.session === "s1"
        ? null
        : {
            body: apiError("unauthorized", "Login required"),
            clearSession: cookies.session !== undefined,
          },
    ),
  post: (cookies, body) =>
    Promise.resolve(
      cookies.session === "s1"
        ? {
            body:
              body === "bad"
                ? apiError("badRequest", "invalid")
                : { accepted: 1, duplicates: 0, ignored: 0 },
            clearSession: false,
          }
        : {
            body: apiError("unauthorized", "Login required"),
            clearSession: cookies.session !== undefined,
          },
    ),
};

const intel: ApiControllers["intel"] = {
  reports: (query, characterId, viewer) =>
    Promise.resolve({
      reports: [],
      personalized: viewer !== null,
      observedAt: `${String(characterId)} ${query["minutes"] ?? ""}`,
    }),
};

const controllers = {
  health: new HealthController(),
  map,
  system,
  jumpBridges,
  auth,
  settings,
  diplomacy,
  activity,
  local,
  threat,
  location,
  gameClient,
  ingest,
  intel,
};
const routes = createApiRoutes(controllers, { secureCookies: false });

function find(method: "GET" | "POST" | "PUT" | "DELETE", path: string, table = routes): ApiRoute {
  const found = table.find((r) => r.method === method && r.path === path);
  if (found === undefined) throw new Error(`No ${method} ${path}`);
  return found;
}

const route = (path: string) => find("GET", path);
const noCookies = { query: {}, cookies: {} };
const ownerParams = { characterId: "90000001" };

describe("createApiRoutes", () => {
  it("routes GET /api/health to the health controller", async () => {
    expect(await route(HEALTH_PATH).handle(noCookies)).toEqual({
      status: 200,
      body: { status: "ok", version: "dev" },
      noStore: true,
    });
  });

  it("routes GET /api/v1/systems/:systemId/neighborhood to the map controller with params and query", async () => {
    const reply = await route(NEIGHBORHOOD_PATH).handle({
      params: { systemId: "7" },
      query: {},
      cookies: {},
    });

    expect(reply).toMatchObject({ status: 200, body: { start: 7, connections: [] } });
    expect(reply.noStore).toBeUndefined();
  });

  it("passes authenticated characterId to GET /api/v1/systems/:systemId/neighborhood unless jumpBridges=false", async () => {
    const neighborhood = route(NEIGHBORHOOD_PATH);

    const authed = await neighborhood.handle({
      params: { systemId: "7" },
      query: {},
      cookies: { yomawari_session: "s1" },
    });
    expect(authed).toMatchObject({
      status: 200,
      body: { start: 7, connections: [{ from: 7, to: 8, kind: "jumpBridge" }] },
      noStore: true,
    });

    const disabled = await neighborhood.handle({
      params: { systemId: "7" },
      query: { jumpBridges: "false" },
      cookies: { yomawari_session: "s1" },
    });
    expect(disabled).toMatchObject({ status: 200, body: { start: 7, connections: [] } });
    expect(disabled.noStore).toBeUndefined();

    const stale = await neighborhood.handle({
      params: { systemId: "7" },
      query: {},
      cookies: { yomawari_session: "old" },
    });
    expect(stale).toMatchObject({
      status: 200,
      body: { start: 7, connections: [] },
      cookies: [
        { name: "yomawari_session", value: "", path: "/", secure: false, maxAgeSeconds: 0 },
      ],
      noStore: true,
    });
  });

  it("routes GET /api/intel/reports to the logged-in character's own reports only", async () => {
    const reports = find("GET", INTEL_REPORTS_PATH);

    expect(
      await reports.handle({ query: { minutes: "30" }, cookies: { yomawari_session: "s1" } }),
    ).toEqual({
      status: 200,
      body: { reports: [], personalized: true, observedAt: "90000001 30" },
      cookies: [],
      noStore: true,
    });
    expect(await reports.handle({ query: {}, cookies: {} })).toMatchObject({
      status: 401,
      noStore: true,
    });
  });

  it("routes POST /api/ingest/events with its own body limit, noStore and cookie cleanup", async () => {
    const ingest = find("POST", INGEST_EVENTS_PATH);

    expect(ingest.maxBodyBytes).toBe(INGEST_MAX_BODY_BYTES);
    expect(await ingest.handle({ query: {}, cookies: { yomawari_session: "s1" } })).toEqual({
      status: 200,
      body: { accepted: 1, duplicates: 0, ignored: 0 },
      cookies: [],
      noStore: true,
    });
    expect(
      await ingest.handle({ query: {}, cookies: { yomawari_session: "s1" }, body: "bad" }),
    ).toMatchObject({ status: 400 });
    expect(await ingest.handle({ query: {}, cookies: { yomawari_session: "old" } })).toMatchObject({
      status: 401,
      cookies: [{ name: "yomawari_session", value: "", maxAgeSeconds: 0 }],
    });
    // Before the body is read, only a sender without a login is turned away.
    expect(await ingest.refuse?.({ query: {}, cookies: { yomawari_session: "s1" } })).toBeNull();
    expect(
      await ingest.refuse?.({ query: {}, cookies: { yomawari_session: "old" } }),
    ).toMatchObject({
      status: 401,
      cookies: [{ name: "yomawari_session", value: "", maxAgeSeconds: 0 }],
      noStore: true,
    });
  });

  it("routes GET /api/threats/gangs to the threat controller", async () => {
    expect(await route(THREAT_GANGS_PATH).handle(noCookies)).toEqual({
      status: 200,
      body: {
        gangs: [
          {
            id: "gang-1",
            memberCount: 3,
            memberIds: [1, 2, 3],
            lastSystemId: 30000142,
            lastSystemName: "Jita",
            lastSeenAt: "2026-12-08T11:30:00.000Z",
            lastSource: "killmail",
            capabilities: ["interdictor"],
            confidence: 0.75,
            sightings: [
              {
                systemId: 30000142,
                systemName: "Jita",
                observedAt: "2026-12-08T11:30:00.000Z",
                source: "killmail",
              },
            ],
          },
        ],
        observedAt: "2026-12-08T12:00:00.000Z",
      },
      cookies: [],
      noStore: true,
    });
  });

  it("gives 400 for badRequest, 404 for notFound and 500 for internal", async () => {
    const neighborhood = route(NEIGHBORHOOD_PATH);
    const ask = (id: string) =>
      neighborhood.handle({ params: { systemId: id }, query: {}, cookies: {} });

    expect((await ask("x")).status).toBe(400);
    expect((await ask("500")).status).toBe(500);
    expect(await ask("8")).toEqual({
      status: 404,
      body: { error: { code: "notFound", message: "unknown" } },
    });
  });

  it("routes GET /api/v1/systems to the system controller with the query", async () => {
    const search = route(SYSTEM_SEARCH_PATH);

    expect(await search.handle({ query: { name: "ji" }, cookies: {} })).toEqual({
      status: 200,
      body: { systemMatches: [{ id: 1, name: "Jita", securityStatus: 0.9, securityBand: "high" }] },
    });
    expect((await search.handle(noCookies)).status).toBe(400);
  });

  it("starts a login: a redirect to CCP and the login cookie for 10 minutes on /api/auth", async () => {
    expect(await route(AUTH_LOGIN_PATH).handle(noCookies)).toEqual({
      status: 302,
      location: "https://sso.test/authorize",
      cookies: [
        {
          name: "yomawari_login",
          value: "st.ver",
          path: "/api/auth",
          secure: false,
          maxAgeSeconds: 600,
        },
      ],
      noStore: true,
    });
  });

  it("finishes a login: clears the login cookie and sets the session cookie", async () => {
    const reply = await route(AUTH_CALLBACK_PATH).handle({
      query: { code: "good" },
      cookies: { yomawari_login: "st.ver" },
    });

    expect(reply).toEqual({
      status: 302,
      location: "http://web.test/",
      cookies: [
        { name: "yomawari_login", value: "", path: "/api/auth", secure: false, maxAgeSeconds: 0 },
        { name: "yomawari_session", value: "s1", path: "/", secure: false, maxAgeSeconds: 2592000 },
      ],
      noStore: true,
    });
  });

  it("after a failed login, clears only the login cookie", async () => {
    const reply = await route(AUTH_CALLBACK_PATH).handle({ query: { code: "bad" }, cookies: {} });

    expect(reply).toMatchObject({ status: 302, location: "http://web.test/?login=failed" });
    expect(reply.cookies?.map((c) => c.name)).toEqual(["yomawari_login"]);
  });

  it("answers me from the session cookie, and clears a cookie of no session", async () => {
    const me = route(AUTH_ME_PATH);

    expect(await me.handle({ query: {}, cookies: { yomawari_session: "s1" } })).toEqual({
      status: 200,
      body: {
        loginAvailable: true,
        session: {
          characterId: 90000001,
          characterName: "Test Pilot",
          scopes: ["esi-characters.read_contacts.v1"],
          createdAt: "2026-12-08T12:00:00.000Z",
          expiresAt: "2027-01-07T12:00:00.000Z",
        },
      },
      cookies: [],
      noStore: true,
    });
    const stale = await me.handle({ query: {}, cookies: { yomawari_session: "old" } });
    expect(stale.cookies).toEqual([
      { name: "yomawari_session", value: "", path: "/", secure: false, maxAgeSeconds: 0 },
    ]);
  });

  it("logs out with DELETE, returns 204 without a body, and clears the session cookie", async () => {
    const reply = await find("DELETE", AUTH_LOGOUT_PATH).handle({
      query: {},
      cookies: { yomawari_session: "s1" },
    });

    expect(reply).toEqual({
      status: 204,
      cookies: [
        { name: "yomawari_session", value: "", path: "/", secure: false, maxAgeSeconds: 0 },
      ],
      noStore: true,
    });
  });

  it("uses Secure __Host- cookies on Path=/ when the web is on https", async () => {
    const secure = createApiRoutes(controllers, { secureCookies: true });
    const login = await find("GET", AUTH_LOGIN_PATH, secure).handle(noCookies);
    const callback = await find("GET", AUTH_CALLBACK_PATH, secure).handle({
      query: { code: "good" },
      cookies: { "__Host-yomawari_login": "st.ver" },
    });

    expect(login.cookies).toEqual([
      {
        name: "__Host-yomawari_login",
        value: "st.ver",
        path: "/",
        secure: true,
        maxAgeSeconds: 600,
      },
    ]);
    expect(callback.cookies?.map((c) => [c.name, c.path, c.secure])).toEqual([
      ["__Host-yomawari_login", "/", true],
      ["__Host-yomawari_session", "/", true],
    ]);
  });

  it("gives 503 when SSO is not configured", async () => {
    const table = createApiRoutes(
      { ...controllers, auth: { ...auth, ...unconfigured } },
      { secureCookies: false },
    );

    expect(await find("GET", AUTH_LOGIN_PATH, table).handle(noCookies)).toEqual({
      status: 503,
      body: { error: { code: "unavailable", message: "SSO not configured" } },
    });
    expect((await find("GET", AUTH_CALLBACK_PATH, table).handle(noCookies)).status).toBe(503);
  });

  it("routes GET and PUT /api/v1/characters/:characterId/settings with noStore, 401, 403, and stale cookie cleanup", async () => {
    const getSettings = find("GET", SETTINGS_PATH);
    const putSettings = find("PUT", SETTINGS_PATH);

    expect(
      await getSettings.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "s1" },
      }),
    ).toEqual({
      status: 200,
      body: {
        intelChannels: [],
        watchRange: 2,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      },
      cookies: [],
      noStore: true,
    });
    expect(await getSettings.handle({ params: ownerParams, ...noCookies })).toEqual({
      status: 401,
      body: { error: { code: "unauthorized", message: "Login required" } },
      cookies: [],
      noStore: true,
    });
    expect(
      await getSettings.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "old" },
      }),
    ).toEqual({
      status: 401,
      body: { error: { code: "unauthorized", message: "Login required" } },
      cookies: [
        { name: "yomawari_session", value: "", path: "/", secure: false, maxAgeSeconds: 0 },
      ],
      noStore: true,
    });
    expect(
      await getSettings.handle({
        params: { characterId: "999" },
        query: {},
        cookies: { yomawari_session: "s1" },
      }),
    ).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
    expect(
      await getSettings.handle({
        params: { characterId: "abc" },
        query: {},
        cookies: { yomawari_session: "s1" },
      }),
    ).toMatchObject({ status: 400, body: { error: { code: "badRequest" } } });

    expect(
      await putSettings.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "s1" },
        body: {
          intelChannels: ["Delve Intel"],
          watchRange: 4,
          locale: "en",
          reportMinutes: 10,
          alertJumps: 5,
          alertSound: true,
        },
      }),
    ).toEqual({
      status: 200,
      body: {
        intelChannels: ["Delve Intel"],
        watchRange: 4,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
      },
      cookies: [],
      noStore: true,
    });
    expect(
      await putSettings.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "s1" },
        body: "bad",
      }),
    ).toEqual({
      status: 400,
      body: { error: { code: "badRequest", message: "invalid" } },
      cookies: [],
      noStore: true,
    });
  });

  it("routes GET and PUT /api/v1/characters/:characterId/jump-bridges with noStore, 401, 403, and stale cookie cleanup", async () => {
    const getBridges = find("GET", JUMP_BRIDGES_PATH);
    const putBridges = find("PUT", JUMP_BRIDGES_PATH);

    expect(
      await getBridges.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "s1" },
      }),
    ).toEqual({
      status: 200,
      body: { bridges: [] },
      cookies: [],
      noStore: true,
    });
    expect(await getBridges.handle({ params: ownerParams, ...noCookies })).toEqual({
      status: 401,
      body: { error: { code: "unauthorized", message: "Login required" } },
      cookies: [],
      noStore: true,
    });
    expect(
      await getBridges.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "old" },
      }),
    ).toEqual({
      status: 401,
      body: { error: { code: "unauthorized", message: "Login required" } },
      cookies: [
        { name: "yomawari_session", value: "", path: "/", secure: false, maxAgeSeconds: 0 },
      ],
      noStore: true,
    });
    expect(
      await getBridges.handle({
        params: { characterId: "999" },
        query: {},
        cookies: { yomawari_session: "s1" },
      }),
    ).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });

    expect(
      await putBridges.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "s1" },
        body: { bridges: [{ from: 30000142, to: 30004759 }] },
      }),
    ).toEqual({
      status: 200,
      body: {
        bridges: [{ from: 30000142, to: 30004759, kind: "jumpBridge" }],
      },
      cookies: [],
      noStore: true,
    });
    expect(
      await putBridges.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "s1" },
        body: "bad",
      }),
    ).toEqual({
      status: 400,
      body: { error: { code: "badRequest", message: "invalid" } },
      cookies: [],
      noStore: true,
    });
    expect(
      await putBridges.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "old" },
        body: { bridges: [] },
      }),
    ).toEqual({
      status: 401,
      body: { error: { code: "unauthorized", message: "Login required" } },
      cookies: [
        { name: "yomawari_session", value: "", path: "/", secure: false, maxAgeSeconds: 0 },
      ],
      noStore: true,
    });
  });

  it("routes GET /api/threats/gangs to the threat controller", async () => {
    expect(await route(THREAT_GANGS_PATH).handle(noCookies)).toEqual({
      status: 200,
      body: {
        gangs: [
          {
            id: "gang-1",
            memberCount: 3,
            memberIds: [1, 2, 3],
            lastSystemId: 30000142,
            lastSystemName: "Jita",
            lastSeenAt: "2026-12-08T11:30:00.000Z",
            lastSource: "killmail",
            capabilities: ["interdictor"],
            confidence: 0.75,
            sightings: [
              {
                systemId: 30000142,
                systemName: "Jita",
                observedAt: "2026-12-08T11:30:00.000Z",
                source: "killmail",
              },
            ],
          },
        ],
        observedAt: "2026-12-08T12:00:00.000Z",
      },
      cookies: [],
      noStore: true,
    });
  });

  it("routes GET /api/diplomacy/sovereignty/holder with the query", async () => {
    const holder = route(DIPLOMACY_HOLDER_PATH);

    expect(await holder.handle({ query: { systemId: "30004759" }, cookies: {} })).toEqual({
      status: 200,
      body: { holder: null },
    });
    expect((await holder.handle(noCookies)).status).toBe(400);
  });

  it("routes GET /api/diplomacy/sovereignty with noStore, optional auth, stale cookie cleanup, and 503", async () => {
    const sovereignty = route(DIPLOMACY_SOVEREIGNTY_PATH);

    expect(await sovereignty.handle(noCookies)).toEqual({
      status: 200,
      body: { systems: [{ systemId: 30004759, relation: "neutral" }], personalized: false },
      cookies: [],
      noStore: true,
    });
    expect(await sovereignty.handle({ query: {}, cookies: { yomawari_session: "s1" } })).toEqual({
      status: 200,
      body: { systems: [{ systemId: 30004759, relation: "friendly" }], personalized: true },
      cookies: [],
      noStore: true,
    });
    expect(await sovereignty.handle({ query: {}, cookies: { yomawari_session: "old" } })).toEqual({
      status: 200,
      body: { systems: [{ systemId: 30004759, relation: "neutral" }], personalized: false },
      cookies: [
        { name: "yomawari_session", value: "", path: "/", secure: false, maxAgeSeconds: 0 },
      ],
      noStore: true,
    });

    const failingTable = createApiRoutes(
      {
        ...controllers,
        diplomacy: {
          ...diplomacy,
          sovereignty: () =>
            Promise.resolve(apiError("unavailable", "Sovereignty data is temporarily unavailable")),
        },
      },
      { secureCookies: false },
    );
    expect(await find("GET", DIPLOMACY_SOVEREIGNTY_PATH, failingTable).handle(noCookies)).toEqual({
      status: 503,
      body: {
        error: { code: "unavailable", message: "Sovereignty data is temporarily unavailable" },
      },
      cookies: [],
      noStore: true,
    });
  });

  it("routes GET /api/v1/characters/:characterId/location for a logged-in character only, with noStore", async () => {
    const current = route(LOCATION_PATH);

    expect(
      await current.handle({ params: ownerParams, query: {}, cookies: { yomawari_session: "s1" } }),
    ).toEqual({
      status: 200,
      body: { systemId: 30000142 },
      cookies: [],
      noStore: true,
    });
    expect(await current.handle({ params: ownerParams, ...noCookies })).toEqual({
      status: 401,
      body: apiError("unauthorized", "Login required"),
      cookies: [],
      noStore: true,
    });
    expect(
      await current.handle({
        params: ownerParams,
        query: {},
        cookies: { yomawari_session: "old" },
      }),
    ).toMatchObject({
      status: 401,
      cookies: [{ name: "yomawari_session", value: "", maxAgeSeconds: 0 }],
    });
    expect(
      await current.handle({
        params: { characterId: "999" },
        query: {},
        cookies: { yomawari_session: "s1" },
      }),
    ).toMatchObject({ status: 403, body: { error: { code: "forbidden" } } });
  });

  it("answers GET /api/v1/characters/:characterId/location with 503 when the refresh failed, 401 when the session just ended", async () => {
    const withEsiToken = (esiToken: ApiControllers["auth"]["esiToken"]) =>
      find(
        "GET",
        LOCATION_PATH,
        createApiRoutes({ ...controllers, auth: { ...auth, esiToken } }, { secureCookies: false }),
      ).handle({ params: ownerParams, query: {}, cookies: { yomawari_session: "s1" } });

    expect(
      await withEsiToken(() =>
        Promise.resolve({ token: null, clearSession: false, refreshFailed: true }),
      ),
    ).toMatchObject({ status: 503, noStore: true });
    expect(
      await withEsiToken(() => Promise.resolve({ token: null, clearSession: true })),
    ).toMatchObject({
      status: 401,
      cookies: [{ name: "yomawari_session", value: "", maxAgeSeconds: 0 }],
    });
  });

  it("routes the game client commands for a logged-in character only, returning 202 on success", async () => {
    const session = { yomawari_session: "s1" };
    const information = find("POST", GAME_INFORMATION_PATH);

    expect(
      await route(GAME_ONLINE_PATH).handle({ params: ownerParams, query: {}, cookies: session }),
    ).toMatchObject({
      status: 200,
      noStore: true,
    });
    expect(
      await find("POST", GAME_WAYPOINT_PATH).handle({
        params: ownerParams,
        query: {},
        cookies: session,
        body: {},
      }),
    ).toEqual({ status: 202, body: { status: "sent" }, cookies: [], noStore: true });
    expect(
      await information.handle({
        params: ownerParams,
        query: {},
        cookies: session,
        body: { systemId: 30000142 },
      }),
    ).toEqual({ status: 202, body: { status: "sent" }, cookies: [], noStore: true });
    expect(
      await information.handle({
        params: ownerParams,
        query: {},
        cookies: session,
        body: "missing-scope",
      }),
    ).toMatchObject({
      status: 403,
      body: { error: { code: "forbidden", reason: "scopeMissing" } },
    });
    expect(
      await information.handle({
        params: { characterId: "999" },
        query: {},
        cookies: session,
        body: { systemId: 30000142 },
      }),
    ).toMatchObject({ status: 403 });
    for (const path of [GAME_WAYPOINT_PATH, GAME_INFORMATION_PATH]) {
      expect(await find("POST", path).handle({ params: ownerParams, ...noCookies })).toMatchObject({
        status: 401,
      });
    }
    expect(
      await route(GAME_ONLINE_PATH).handle({ params: ownerParams, ...noCookies }),
    ).toMatchObject({ status: 401 });
  });

  it("routes GET /api/activity/systems to the activity controller and maps unavailable to 503", async () => {
    expect(await route(ACTIVITY_SYSTEMS_PATH).handle(noCookies)).toEqual({
      status: 200,
      body: {
        systems: [
          {
            systemId: 30000142,
            shipJumps: 900,
            shipKills: 2,
            podKills: 1,
            npcKills: 15,
            recentKills: 1,
          },
        ],
        observedAt: "2026-12-08T12:00:00.000Z",
      },
    });

    const failingTable = createApiRoutes(
      {
        ...controllers,
        activity: {
          ...activity,
          systems: () =>
            Promise.resolve(
              apiError("unavailable", "System activity data is temporarily unavailable"),
            ),
        },
      },
      { secureCookies: false },
    );
    expect(await find("GET", ACTIVITY_SYSTEMS_PATH, failingTable).handle(noCookies)).toEqual({
      status: 503,
      body: {
        error: { code: "unavailable", message: "System activity data is temporarily unavailable" },
      },
    });
  });

  it("routes GET /api/activity/recent-kills, with 503 while there is no data", async () => {
    const recent = find("GET", ACTIVITY_RECENT_KILLS_PATH);
    const observedAt = "2026-12-08T12:00:00.000Z";

    expect(await recent.handle(noCookies)).toEqual({
      status: 200,
      body: {
        kills: [],
        records: [],
        recordsTruncated: false,
        since: "2026-12-08T11:45:00.000Z",
        truncated: false,
        personalized: false,
        observedAt,
      },
      cookies: [],
      noStore: true,
    });
    expect(await recent.handle({ query: {}, cookies: { yomawari_session: "s1" } })).toMatchObject({
      body: { personalized: true },
    });

    const failingTable = createApiRoutes(
      {
        ...controllers,
        activity: {
          ...activity,
          recentKills: () => Promise.resolve(apiError("unavailable", "No data")),
        },
      },
      { secureCookies: false },
    );
    const failing = find("GET", ACTIVITY_RECENT_KILLS_PATH, failingTable);
    expect((await failing.handle(noCookies)).status).toBe(503);
  });

  it("routes GET /api/activity/kills with the query", async () => {
    const kills = find("GET", ACTIVITY_SYSTEM_KILLS_PATH);

    expect(await kills.handle({ query: { systemId: "30000142" }, cookies: {} })).toEqual({
      status: 200,
      body: {
        systemId: 30000142,
        kills: [],
        missing: null,
        personalized: false,
        observedAt: "2026-12-08T12:00:00.000Z",
      },
      cookies: [],
      noStore: true,
    });
    expect((await kills.handle({ query: {}, cookies: {} })).status).toBe(400);
  });

  it("routes POST /api/local/analyze with optional auth, noStore, stale cookie cleanup, and 400", async () => {
    const analyze = find("POST", LOCAL_ANALYZE_PATH);

    expect(await analyze.handle({ query: {}, cookies: {}, body: { text: "Alice" } })).toEqual({
      status: 200,
      body: {
        verdict: "safe",
        reasons: [],
        pilots: [],
        gangs: [],
        personalized: false,
        analyzedAt: "2026-12-08T12:00:00.000Z",
      },
      cookies: [],
      noStore: true,
    });

    expect(
      await analyze.handle({
        query: {},
        cookies: { yomawari_session: "s1" },
        body: { text: "Alice" },
      }),
    ).toEqual({
      status: 200,
      body: {
        verdict: "safe",
        reasons: [],
        pilots: [],
        gangs: [],
        personalized: true,
        analyzedAt: "2026-12-08T12:00:00.000Z",
      },
      cookies: [],
      noStore: true,
    });

    expect(
      await analyze.handle({
        query: {},
        cookies: { yomawari_session: "old" },
        body: "bad",
      }),
    ).toEqual({
      status: 400,
      body: { error: { code: "badRequest", message: "invalid" } },
      cookies: [
        { name: "yomawari_session", value: "", path: "/", secure: false, maxAgeSeconds: 0 },
      ],
      noStore: true,
    });
  });

  it("routes GET /api/threats/gangs to the threat controller", async () => {
    expect(await route(THREAT_GANGS_PATH).handle(noCookies)).toEqual({
      status: 200,
      body: {
        gangs: [
          {
            id: "gang-1",
            memberCount: 3,
            memberIds: [1, 2, 3],
            lastSystemId: 30000142,
            lastSystemName: "Jita",
            lastSeenAt: "2026-12-08T11:30:00.000Z",
            lastSource: "killmail",
            capabilities: ["interdictor"],
            confidence: 0.75,
            sightings: [
              {
                systemId: 30000142,
                systemName: "Jita",
                observedAt: "2026-12-08T11:30:00.000Z",
                source: "killmail",
              },
            ],
          },
        ],
        observedAt: "2026-12-08T12:00:00.000Z",
      },
      cookies: [],
      noStore: true,
    });
  });

  it("has no duplicate method and path pairs", () => {
    const keys = routes.map((r) => `${r.method} ${r.path}`);

    expect(new Set(keys).size).toBe(keys.length);
  });

  it("requires an active session on every protected HTTP route before reading the body", async () => {
    const app = createHttpHandler(routes, { webOrigin: "http://localhost:5173" });
    for (const { method, path, access } of routes) {
      if (access !== "session") continue;
      const url = path.replace(/:[A-Za-z0-9_]+(?:\{[^}]+\})?/g, "7");
      const response = await app.request(url, {
        method,
        ...(method === "GET" ? {} : { body: "malformed JSON" }),
      });
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ error: { code: "unauthorized" } });
    }
  });

  it("matches docs/cloud/openapi.yaml 1-to-1 by method, path, and response status codes (excluding x-planned, x-cloud-only, and x-legacy status codes)", () => {
    const specPath = resolve(import.meta.dirname, "../../../../docs/cloud/openapi.yaml");
    const doc = parseYaml(readFileSync(specPath, "utf8")) as {
      paths?: Record<string, Record<string, unknown>>;
    };
    const httpMethods = new Set([
      "get",
      "post",
      "put",
      "delete",
      "patch",
      "options",
      "head",
      "trace",
    ]);
    const specKeys: string[] = [];
    const specAccess = new Map<string, ApiRoute["access"]>();
    const specResponses = new Map<string, number[]>();
    for (const [path, pathItem] of Object.entries(doc.paths ?? {})) {
      for (const [method, rawOp] of Object.entries(pathItem)) {
        if (!httpMethods.has(method)) continue;
        if (typeof rawOp !== "object" || rawOp === null) continue;
        const operation = rawOp as Record<string, unknown>;
        if (Boolean(operation["x-planned"]) || Boolean(operation["x-cloud-only"])) continue;
        const key = `${method.toUpperCase()} ${path}`;
        specKeys.push(key);
        const security = operation["security"];
        specAccess.set(
          key,
          Array.isArray(security) && security.length === 0 ? "public" : "session",
        );
        if (operation["x-legacy"] !== undefined && operation["x-legacy"] !== false) continue;
        const responses = (operation["responses"] ?? {}) as Record<string, unknown>;
        const codes = Object.entries(responses)
          .filter(
            ([, resp]) =>
              !(
                typeof resp === "object" &&
                resp !== null &&
                Boolean((resp as Record<string, unknown>)["x-cloud-only"])
              ),
          )
          .map(([code]) => Number(code))
          .filter((code) => Number.isInteger(code))
          .sort((a, b) => a - b);
        specResponses.set(key, codes);
      }
    }

    const toSpecKey = (r: ApiRoute) =>
      `${r.method} ${r.path.replace(/:([A-Za-z0-9_]+)(?:\{[^}]+\})?/g, "{$1}")}`;

    const routeKeys = routes.map(toSpecKey);
    expect(routeKeys.sort()).toEqual(specKeys.sort());
    expect(new Map(routes.map((route) => [toSpecKey(route), route.access]))).toEqual(specAccess);

    const routeResponses = new Map(
      routes
        .filter((r) => specResponses.has(toSpecKey(r)))
        .map((r) => [toSpecKey(r), [...r.responses].sort((a, b) => a - b)]),
    );
    expect([...routeResponses.entries()].sort()).toEqual([...specResponses.entries()].sort());
  });

  it("returns only status codes declared in each route's responses list", async () => {
    const authed = { params: ownerParams, query: {}, cookies: { yomawari_session: "s1" } };
    const checks: readonly [ApiRoute, Awaited<ReturnType<ApiRoute["handle"]>>][] = [
      [route(HEALTH_PATH), await route(HEALTH_PATH).handle(noCookies)],
      [
        route(NEIGHBORHOOD_PATH),
        await route(NEIGHBORHOOD_PATH).handle({
          params: { systemId: "7" },
          query: {},
          cookies: {},
        }),
      ],
      [
        route(NEIGHBORHOOD_PATH),
        await route(NEIGHBORHOOD_PATH).handle({
          params: { systemId: "x" },
          query: {},
          cookies: {},
        }),
      ],
      [
        route(NEIGHBORHOOD_PATH),
        await route(NEIGHBORHOOD_PATH).handle({
          params: { systemId: "8" },
          query: {},
          cookies: {},
        }),
      ],
      [
        route(SYSTEM_SEARCH_PATH),
        await route(SYSTEM_SEARCH_PATH).handle({ query: { name: "ji" }, cookies: {} }),
      ],
      [route(SYSTEM_SEARCH_PATH), await route(SYSTEM_SEARCH_PATH).handle(noCookies)],
      [route(AUTH_LOGIN_PATH), await route(AUTH_LOGIN_PATH).handle(noCookies)],
      [
        route(AUTH_CALLBACK_PATH),
        await route(AUTH_CALLBACK_PATH).handle({
          query: { code: "good" },
          cookies: { yomawari_login: "st.ver" },
        }),
      ],
      [route(AUTH_ME_PATH), await route(AUTH_ME_PATH).handle(noCookies)],
      [find("DELETE", AUTH_LOGOUT_PATH), await find("DELETE", AUTH_LOGOUT_PATH).handle(noCookies)],
      [find("GET", SETTINGS_PATH), await find("GET", SETTINGS_PATH).handle(authed)],
      [
        find("GET", SETTINGS_PATH),
        await find("GET", SETTINGS_PATH).handle({ params: ownerParams, ...noCookies }),
      ],
      [
        find("PUT", SETTINGS_PATH),
        await find("PUT", SETTINGS_PATH).handle({ ...authed, body: {} }),
      ],
      [find("GET", JUMP_BRIDGES_PATH), await find("GET", JUMP_BRIDGES_PATH).handle(authed)],
      [
        find("PUT", JUMP_BRIDGES_PATH),
        await find("PUT", JUMP_BRIDGES_PATH).handle({ ...authed, body: {} }),
      ],
      [
        route(DIPLOMACY_SOVEREIGNTY_PATH),
        await route(DIPLOMACY_SOVEREIGNTY_PATH).handle(noCookies),
      ],
      [route(ACTIVITY_SYSTEMS_PATH), await route(ACTIVITY_SYSTEMS_PATH).handle(noCookies)],
      [route(LOCATION_PATH), await route(LOCATION_PATH).handle(authed)],
      [route(GAME_ONLINE_PATH), await route(GAME_ONLINE_PATH).handle(authed)],
      [
        find("POST", GAME_WAYPOINT_PATH),
        await find("POST", GAME_WAYPOINT_PATH).handle({ ...authed, body: {} }),
      ],
      [
        find("POST", GAME_INFORMATION_PATH),
        await find("POST", GAME_INFORMATION_PATH).handle({
          ...authed,
          body: { systemId: 30000142 },
        }),
      ],
      [
        find("POST", GAME_INFORMATION_PATH),
        await find("POST", GAME_INFORMATION_PATH).handle({ ...authed, body: "missing-scope" }),
      ],
    ];

    for (const [entry, reply] of checks) {
      expect(
        entry.responses,
        `${entry.method} ${entry.path} returned undeclared status ${String(reply.status)}`,
      ).toContain(reply.status);
    }
  });
});
