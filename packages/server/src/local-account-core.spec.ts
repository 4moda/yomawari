import { once } from "node:events";
import type { Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
  type AuthOnlineRosterLocationsResponse,
  AUTH_ROSTER_PATH,
  AUTH_SELECT_CHARACTER_PATH,
} from "@yomawari/shared/auth";
import { startSession } from "@yomawari/shared/domain/identity/session.entity";
import { restoreJumpBridgeSet } from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  jumpBridgesPath,
  jumpBridgesSyncPath,
  LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
} from "@yomawari/shared/jump-bridges";
import { locationPath } from "@yomawari/shared/location";
import { settingsPath } from "@yomawari/shared/settings";
import {
  ANSIBLEX_SCOPES,
  ANSIBLEX_SOURCE_TOKEN,
  type AnsiblexSource,
} from "./application/cartography/ansiblex-source.port";
import { ESI_SCOPE_READ_ONLINE, type GameClient } from "./application/game-client/game-client.port";
import { JUMP_GRAPH_TOKEN } from "./application/cartography/star-map.port";
import { EVE_SSO_TOKEN, type EveSso } from "./application/identity/eve-sso.port";
import { HISTORY_INTERVAL_MS } from "./application/activity/killmail-files.port";
import type { FeedPosition } from "./application/activity/killmail-feed.port";
import { SESSION_REPOSITORY_TOKEN } from "./application/identity/session-repository.port";
import { SESSION_SECRETS_TOKEN } from "./application/identity/session-secrets.port";
import {
  GET_PLAYER_LOCATION_USECASE_TOKEN,
  GetPlayerLocationUseCase,
} from "./application/location/get-player-location.usecase";
import {
  ESI_SCOPE_READ_LOCATION,
  type LocationSource,
} from "./application/location/location-source.port";
import { registerSqliteStorage } from "./composition/sqlite.registry";
import { Container } from "./di/container";
import { R2z2StateRepository } from "./infrastructure/activity/r2z2-state.repository";
import { SqliteJumpBridgeSetRepository } from "./infrastructure/cartography/jump-bridge/sqlite-jump-bridge-set.repository";
import { SqliteAccountRepository } from "./infrastructure/identity/account/sqlite-account.repository";
import { NodeSessionSecrets } from "./infrastructure/identity/session-secrets.client";
import { createLocalAccountHost } from "./local-account-core";

const LATEST = "/killmails/v1/latest.json";
const WEB_ORIGIN = "http://127.0.0.1:4173";
const A = toCharacterId(101);
const B = toCharacterId(102);
const C = toCharacterId(103);
const WEST = toSystemId(30_000_011);
const EAST = toSystemId(30_000_012);
const scopes = [...ANSIBLEX_SCOPES, ESI_SCOPE_READ_LOCATION];

function cookie(response: Response, name: string): string {
  const found = response.headers.getSetCookie().find((value) => value.startsWith(name + "="));
  if (!found) throw new Error("Missing fixture cookie");
  return found.split(";")[0] ?? "";
}

function fixture(db: DatabaseSync, rosterOnline = false) {
  // Deliberately no normal core registry and no Feed/Intel/standing/game/WS dependencies.
  const container = new Container();
  registerSqliteStorage(container, db);
  container.register(SESSION_SECRETS_TOKEN, { useValue: new NodeSessionSecrets() });
  let sequence = 0;
  const revoke = vi.fn(() => Promise.resolve());
  const fixtureScopes = rosterOnline ? [...scopes, ESI_SCOPE_READ_ONLINE] : scopes;
  const characters = new Map([
    ["a", A],
    ["b", B],
    ["c", C],
  ]);
  const refresh = vi.fn<EveSso["refresh"]>((oldToken) => {
    const code = oldToken.replace(/^fixture-refresh-/, "");
    const characterId = characters.get(code);
    if (characterId === undefined || oldToken !== "fixture-refresh-" + code)
      throw new Error("Unknown synthetic grant");
    return Promise.resolve({
      characterId,
      accessToken: "fixture-access-" + code,
      characterOwnerHash: "fixture-owner-" + code,
      expiresAt: new Date(Date.now() + 60_000),
      refreshToken: null,
      scopes: fixtureScopes,
    });
  });
  container.register(EVE_SSO_TOKEN, {
    useValue: {
      startLogin() {
        const state = "state" + String(++sequence);
        return {
          state,
          codeVerifier: "fake-pkce",
          url: "https://sso.example.test/?state=" + state,
        };
      },
      exchangeCode(code, verifier) {
        const characterId = characters.get(code);
        if (characterId === undefined || verifier !== "fake-pkce")
          throw new Error("Unknown synthetic authorization");
        return Promise.resolve({
          characterId,
          characterName: "Synthetic " + code.toUpperCase(),
          characterOwnerHash: "fixture-owner-" + code,
          scopes: fixtureScopes,
          refreshToken: "fixture-refresh-" + code,
        });
      },
      refresh,
      revoke,
    },
  });
  const fetchSystemId = vi.fn<LocationSource["fetchSystemId"]>((character, token) => {
    if (character === A && token === "fixture-access-a") return Promise.resolve(WEST);
    if (character === B && token === "fixture-access-b") return Promise.resolve(EAST);
    if (character === C && token === "fixture-access-c") return Promise.resolve(WEST);
    throw new Error("Synthetic selection and grant disagree");
  });
  const location = new GetPlayerLocationUseCase({ fetchSystemId });
  container.register(GET_PLAYER_LOCATION_USECASE_TOKEN, { useValue: location });
  const systems = [
    [WEST, "West Hub"],
    [EAST, "East Hub"],
  ] as const;
  const graph = JumpGraph.build(
    systems.map(([id, name]) =>
      createSolarSystem({
        id,
        name,
        regionId: 1,
        constellationId: 1,
        securityStatus: -0.2,
        position: { x: 0, y: 0, z: 0 },
        position2D: { x: 0, y: 0 },
      }),
    ),
    [],
  );
  container.register(JUMP_GRAPH_TOKEN, { useValue: graph });
  container.register(ANSIBLEX_SOURCE_TOKEN, {
    useValue: {
      find(character, token) {
        if (character !== A || token !== "fixture-access-a")
          throw new Error("Wrong synthetic Ansiblex owner/grant");
        return Promise.resolve([{ systemId: WEST, name: "West Hub \u00bb East Hub" }]);
      },
    },
  });
  return { container, revoke, refresh, fetchSystemId };
}

async function listenLocally(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing loopback port");
  const base = "http://127.0.0.1:" + String(address.port);
  return (path: string, options?: RequestInit) => {
    const headers = new Headers(options?.headers);
    headers.set("Connection", "close");
    return fetch(base + path, { ...options, redirect: "manual", headers });
  };
}

type LoopbackRequest = Awaited<ReturnType<typeof listenLocally>>;

async function loginAs(request: LoopbackRequest, code: "a" | "c" = "a") {
  const login = await request(AUTH_LOGIN_PATH);
  expect(login.status).toBe(302);
  const pendingState = new URL(login.headers.get("location") ?? "").searchParams.get("state");
  const callback = await request(`${AUTH_CALLBACK_PATH}?code=${code}&state=${pendingState ?? ""}`, {
    headers: { Cookie: cookie(login, "yomawari_login") },
  });
  expect(callback.status).toBe(302);
  expect(callback.headers.get("location")).toBe(WEB_ORIGIN + "/");
  const session = cookie(callback, "yomawari_session");
  return session;
}

async function addB(request: LoopbackRequest, headers: Record<string, string>) {
  const add = await request(AUTH_ROSTER_PATH, { method: "POST", headers });
  expect(add.status).toBe(202);
  const addBody: unknown = await add.json();
  if (
    typeof addBody !== "object" ||
    addBody === null ||
    !("redirect" in addBody) ||
    typeof addBody.redirect !== "string"
  )
    throw new Error("Missing synthetic Add redirect");
  const addState = new URL(addBody.redirect).searchParams.get("state") ?? "";
  const linked = await request(`${AUTH_CALLBACK_PATH}?code=b&state=${addState}`, { headers });
  expect(linked.headers.get("location")).toBe(WEB_ORIGIN + "/");
  expect(linked.headers.getSetCookie().every((line) => !line.startsWith("yomawari_session="))).toBe(
    true,
  );
}

async function selectCharacter(
  request: LoopbackRequest,
  headers: Record<string, string>,
  characterId: number,
  generation: number,
) {
  const selected = await request(AUTH_SELECT_CHARACTER_PATH, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ characterId, generation }),
  });
  expect(selected.status).toBe(204);
  expect(selected.headers.getSetCookie()).toEqual([]);
}

async function addAndSelectB(request: LoopbackRequest, headers: Record<string, string>) {
  await addB(request, headers);
  await selectCharacter(request, headers, B, 0);
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

async function close(server: Server) {
  if (server.listening) {
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
}

describe("explicit local account HTTP host", () => {
  it("uses only the narrow selected-character core over real loopback HTTP", async () => {
    const db = new DatabaseSync(":memory:");
    const { container, revoke } = fixture(db);
    const server = createLocalAccountHost(container, {
      webUrl: WEB_ORIGIN,
      secureCookies: false,
      experimentalSharedSettings: true,
      experimentalCharacterAnsiblex: true,
      experimentalRosterOnline: { isOnline: () => Promise.reject(new Error("Missing map opt-in")) },
    });
    try {
      expect(server.listening).toBe(false);
      expect(server.listenerCount("upgrade")).toBe(0);
      const request = await listenLocally(server);
      const session = await loginAs(request);
      const headers = { Cookie: session, Origin: WEB_ORIGIN };

      const first = await request(AUTH_ME_PATH, { headers });
      const me: unknown = await first.json();
      expect(first.headers.get("cache-control")).toBe("no-store");
      expect(me).toMatchObject({
        sharedSettingsAvailable: true,
        characterAnsiblexAvailable: true,
        session: { characterId: A },
        selectionGeneration: 0,
      });
      expect(me).not.toHaveProperty("staticUniverseMapAvailable");
      expect(me).not.toHaveProperty("latestSnapshotAvailable");
      expect(me).not.toHaveProperty("onlineRosterLocationsAvailable");
      expect(me).not.toHaveProperty("eventStream");
      expect(JSON.stringify(me)).not.toContain("fixture-refresh");
      expect(await (await request(locationPath(A), { headers })).json()).toEqual({
        systemId: WEST,
      });

      const shared = {
        intelChannels: ["Synthetic"],
        watchRange: 3,
        locale: "en",
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: false,
      };
      const saved = await request(settingsPath(A), {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(shared),
      });
      expect(saved.status).toBe(200);
      const aBridges = await request(jumpBridgesSyncPath(A), { method: "POST", headers });
      expect(await aBridges.json()).toEqual({
        bridges: [{ from: WEST, to: EAST, kind: "jumpBridge" }],
      });

      await addAndSelectB(request, headers);
      expect(await (await request(locationPath(B), { headers })).json()).toEqual({
        systemId: EAST,
      });
      expect((await request(locationPath(A), { headers })).status).toBe(403);
      expect(await (await request(settingsPath(B), { headers })).json()).toEqual(shared);
      expect(await (await request(jumpBridgesPath(B), { headers })).json()).toEqual({
        bridges: [],
      });

      const absent = [
        ["GET", "/api/health"],
        ["GET", AUTH_ONLINE_ROSTER_LOCATIONS_PATH],
        ["GET", "/api/v1/systems"],
        ["GET", "/api/v1/systems/30000011/neighborhood"],
        ["GET", "/api/v1/system-activities"],
        ["GET", "/api/v1/sovereignties"],
        ["GET", "/universe.json"],
        ["GET", "/killmails/latest.json"],
        ["GET", LATEST],
        ["GET", "/?v=1&ticket=synthetic"],
        ["GET", "/api/v1/characters/102/contact-lists"],
        ["GET", "/api/v1/characters/102/online-status"],
        ["POST", "/api/v1/characters/102/waypoints"],
        ["POST", "/api/v1/characters/102/information-windows"],
        ["POST", "/api/test/killmails/1/1"],
        ["PUT", jumpBridgesPath(B)],
      ] as const;
      for (const [method, path] of absent)
        expect((await request(path, { method, headers })).status, method + " " + path).toBe(404);
      expect(server.listenerCount("upgrade")).toBe(0);
      expect(
        db
          .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'sessions'")
          .get(),
      ).toBeUndefined();
      expect(revoke).not.toHaveBeenCalled();
    } finally {
      await close(server);
      db.close();
    }
  });

  it.each([
    {
      name: "minimal core",
      options: {},
      enabled: { settings: false, ansiblex: false, autoAnsiblex: false, onlineRoster: false },
    },
    {
      name: "auto-sync without character Ansiblex",
      options: { experimentalAutoAnsiblex: {} },
      enabled: { settings: false, ansiblex: false, autoAnsiblex: false, onlineRoster: false },
    },
    {
      name: "online roster without static universe map",
      options: { experimentalRosterOnline: { isOnline: () => Promise.resolve(false) } },
      enabled: { settings: false, ansiblex: false, autoAnsiblex: false, onlineRoster: false },
    },
    {
      name: "settings and character Ansiblex",
      options: {
        experimentalSharedSettings: true as const,
        experimentalCharacterAnsiblex: true as const,
      },
      enabled: { settings: true, ansiblex: true, autoAnsiblex: false, onlineRoster: false },
    },
    {
      name: "full local multi-character flags",
      options: {
        experimentalSharedSettings: true as const,
        experimentalCharacterAnsiblex: true as const,
        experimentalAutoAnsiblex: {},
        experimentalStaticUniverseMap: true as const,
        experimentalRosterOnline: { isOnline: () => Promise.resolve(true) },
      },
      enabled: { settings: true, ansiblex: true, autoAnsiblex: true, onlineRoster: true },
    },
  ])("enforces route registration and auth matrix for $name", async ({ options, enabled }) => {
    const db = new DatabaseSync(":memory:");
    const { container } = fixture(db, enabled.onlineRoster);
    const server = createLocalAccountHost(container, {
      webUrl: WEB_ORIGIN,
      secureCookies: false,
      ...options,
    });
    try {
      const request = await listenLocally(server);
      const session = await loginAs(request);
      const headers = { Cookie: session, Origin: WEB_ORIGIN };

      const probes = [
        { method: "GET", path: locationPath(A), on: true, requiresOrigin: false },
        { method: "POST", path: AUTH_SELECT_CHARACTER_PATH, on: true, requiresOrigin: true },
        { method: "GET", path: AUTH_ROSTER_PATH, on: true, requiresOrigin: false },
        { method: "POST", path: AUTH_ROSTER_PATH, on: true, requiresOrigin: true },
        { method: "GET", path: settingsPath(A), on: enabled.settings, requiresOrigin: false },
        { method: "PUT", path: settingsPath(A), on: enabled.settings, requiresOrigin: true },
        { method: "GET", path: jumpBridgesPath(A), on: enabled.ansiblex, requiresOrigin: false },
        {
          method: "POST",
          path: jumpBridgesSyncPath(A),
          on: enabled.ansiblex,
          requiresOrigin: true,
        },
        {
          method: "GET",
          path: LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
          on: enabled.autoAnsiblex,
          requiresOrigin: false,
        },
        {
          method: "POST",
          path: LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
          on: enabled.autoAnsiblex,
          requiresOrigin: true,
        },
        {
          method: "GET",
          path: AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
          on: enabled.onlineRoster,
          requiresOrigin: false,
        },
      ] as const;

      for (const probe of probes) {
        const noAuth = await request(probe.path, {
          method: probe.method,
          headers: { Origin: WEB_ORIGIN },
        });
        expect(noAuth.status, `unauth ${probe.method} ${probe.path}`).toBe(probe.on ? 401 : 404);
        if (probe.on && probe.requiresOrigin) {
          const noOrigin = await request(probe.path, {
            method: probe.method,
            headers: { Cookie: session },
          });
          expect(noOrigin.status, `no-origin ${probe.method} ${probe.path}`).toBe(403);
        }
        if (!probe.on) {
          const authed = await request(probe.path, { method: probe.method, headers });
          expect(authed.status, `disabled ${probe.method} ${probe.path}`).toBe(404);
        }
      }
    } finally {
      await close(server);
      db.close();
    }
  });

  it("serves only the opt-in latest SQLite snapshot to an active account selection", async () => {
    const db = new DatabaseSync(":memory:");
    const feed = new R2z2StateRepository(":memory:");
    const { container, revoke } = fixture(db);
    const read = vi.spyOn(feed, "latestKillmails");
    const server = createLocalAccountHost(container, {
      webUrl: WEB_ORIGIN,
      secureCookies: false,
      experimentalLatestSnapshot: feed,
    });
    try {
      const request = await listenLocally(server);
      const legacy = container.resolve(SESSION_REPOSITORY_TOKEN);
      const secrets = container.resolve(SESSION_SECRETS_TOKEN);
      const legacySecret = secrets.newSecret();
      const legacySession = startSession({
        id: secrets.idOf(legacySecret),
        characterId: A,
        characterName: "Legacy synthetic A",
        scopes,
        refreshToken: null,
        createdAt: new Date(),
      });
      await legacy.put(legacySession);
      expect(await legacy.getMetadata(legacySession.id)).not.toBeNull();

      const unauthorized = [
        new Headers(),
        new Headers({ Cookie: "yomawari_session=" + legacySecret }),
      ];
      for (const headers of unauthorized) {
        const refused = await request(LATEST, { headers });
        expect(refused.status).toBe(401);
        expect(refused.headers.get("cache-control")).toBe("no-store");
        expect(await refused.json()).toEqual({
          error: { code: "unauthorized", message: "Login required" },
        });
      }
      expect(read).not.toHaveBeenCalled();

      const session = await loginAs(request);
      const headers = { Cookie: session, Origin: WEB_ORIGIN };
      const meWithoutMap = await request(AUTH_ME_PATH, { headers });
      expect(await meWithoutMap.json()).not.toHaveProperty("latestSnapshotAvailable");
      const missing = await request(LATEST, { headers });
      expect(missing.status).toBe(404);
      expect(missing.headers.get("cache-control")).toBe("no-store");
      expect(await missing.json()).toEqual({
        error: { code: "notFound", message: "File not found" },
      });

      const nowMs = Date.now();
      const firstWriteMs = nowMs - HISTORY_INTERVAL_MS;
      const timestamp = new Date(firstWriteMs).toISOString();
      const position: FeedPosition = {
        next: 43,
        older: null,
        olderGaps: 0,
        head: 42,
        oldestMs: firstWriteMs,
        lastAnswerMs: nowMs,
        lastAskMs: nowMs,
        catchingUp: false,
        tipRetryAtMs: 0,
        misses: 0,
        skipped: 0,
        files: {
          collectingSinceMs: firstWriteMs,
          sinceMs: firstWriteMs,
          oldestMs: firstWriteMs,
          latestForwardMs: nowMs,
          forwardGapFromMs: null,
          backfillGapToMs: null,
          gaps: [],
          lastSequence: 42,
          caughtUpUntilMs: nowMs + 60_000,
        },
      };
      feed.commit(position, false, null, 0, {
        nowMs: firstWriteMs,
        entries: [],
        current: {
          killmail: {
            id: 12_345,
            sequence: 42,
            systemId: WEST,
            totalValue: 100,
            occurredAt: timestamp,
            publishedAt: timestamp,
            victim: {
              characterId: null,
              corporationId: 77,
              allianceId: null,
              shipTypeId: 88,
              shipGroupId: 99,
            },
            attackers: [],
          },
          names: { 77: "Sample corporation", 88: "Sample ship" },
          tickers: { 77: "SMPL" },
        },
      });
      feed.commit(position, false, null, 0, { nowMs, entries: [] });
      const expected = feed.latestKillmails(nowMs);
      expect(expected).toMatchObject({
        v: 1,
        generatedAt: new Date(nowMs).toISOString(),
        lastSequence: 42,
        lastCursor: 43,
        killmails: [{ id: 12_345, systemId: WEST, cursor: 43 }],
        names: { 77: "Sample corporation", 88: "Sample ship" },
      });
      expect(feed.systemKillmails(WEST)?.killmails).toHaveLength(1);
      read.mockClear();
      const snapshot = async () => {
        const response = await request(LATEST, { headers: { ...headers, "If-None-Match": "*" } });
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-cache, no-store");
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(response.headers.get("content-encoding")).toBe("gzip");
        expect(response.headers.get("etag")).toBeNull();
        const body: unknown = await response.json();
        expect(body).toEqual(expected);
      };
      await snapshot();
      await addAndSelectB(request, headers);
      await snapshot();
      expect(read).toHaveBeenCalledTimes(2);

      for (const [method, path] of [
        ["GET", "/killmails/v1/latest.json/"],
        ["GET", "/killmails/latest.json"],
        ["GET", "/killmails/v1/systems/30000011/history.json"],
        ["GET", "/data/universe.json"],
        ["GET", "/package.json"],
        ["POST", LATEST],
      ] as const) {
        expect((await request(path, { method, headers })).status).toBe(404);
      }
      expect(read).toHaveBeenCalledTimes(2);
      expect(server.listenerCount("upgrade")).toBe(0);

      read.mockImplementationOnce(() => {
        throw new Error("synthetic database details must not escape");
      });
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const failed = await request(LATEST, { headers });
        expect(failed.status).toBe(500);
        expect(failed.headers.get("cache-control")).toBe("no-store");
        expect(await failed.json()).toEqual({
          error: { code: "internal", message: "Internal server error" },
        });
        expect(errorLog.mock.calls).toEqual([
          [
            "HTTP request failed (event=http_unhandled_error, method=GET, route=/killmails/v1/latest.json)",
          ],
        ]);
      } finally {
        errorLog.mockRestore();
      }
      const logout = await request(AUTH_LOGOUT_PATH, { method: "DELETE", headers });
      expect(logout.status).toBe(204);
      const revoked = await request(LATEST, { headers });
      expect(revoked.status).toBe(401);
      expect(revoked.headers.get("cache-control")).toBe("no-store");
      expect(read).toHaveBeenCalledTimes(3);
      expect(revoke).not.toHaveBeenCalled();
    } finally {
      await close(server);
      feed.close();
      db.close();
    }
  });

  it("returns only live, positively online and located characters of the cookie's account", async () => {
    const db = new DatabaseSync(":memory:");
    const { container, refresh, fetchSystemId } = fixture(db, true);
    const isOnline = vi.fn<GameClient["isOnline"]>((characterId, accessToken) => {
      const tokens: ReadonlyMap<number, string> = new Map([
        [A, "fixture-access-a"],
        [B, "fixture-access-b"],
        [C, "fixture-access-c"],
      ]);
      if (tokens.get(characterId) !== accessToken) throw new Error("Wrong synthetic online grant");
      return Promise.resolve(true);
    });
    const server = createLocalAccountHost(container, {
      webUrl: WEB_ORIGIN,
      secureCookies: false,
      experimentalStaticUniverseMap: true,
      experimentalRosterOnline: { isOnline },
      experimentalCharacterAnsiblex: true,
    });
    try {
      const request = await listenLocally(server);
      const path = AUTH_ONLINE_ROSTER_LOCATIONS_PATH;
      expect((await request(path)).status).toBe(401);
      const legacy = container.resolve(SESSION_REPOSITORY_TOKEN);
      const secrets = container.resolve(SESSION_SECRETS_TOKEN);
      const oldSecret = secrets.newSecret();
      await legacy.put(
        startSession({
          id: secrets.idOf(oldSecret),
          characterId: A,
          characterName: "Legacy synthetic A",
          scopes: [...scopes, ESI_SCOPE_READ_ONLINE],
          refreshToken: null,
          createdAt: new Date(),
        }),
      );
      expect(
        (await request(path, { headers: { Cookie: "yomawari_session=" + oldSecret } })).status,
      ).toBe(401);
      expect(isOnline).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();

      const alpha = { Cookie: await loginAs(request), Origin: WEB_ORIGIN };
      await addB(request, alpha);
      const other = { Cookie: await loginAs(request, "c"), Origin: WEB_ORIGIN };
      expect(await (await request(AUTH_ME_PATH, { headers: alpha })).json()).toMatchObject({
        staticUniverseMapAvailable: true,
        onlineRosterLocationsAvailable: true,
      });

      const bridges = [{ from: WEST, to: EAST }];
      const repo = new SqliteJumpBridgeSetRepository(db);
      await repo.put(restoreJumpBridgeSet(ownerIdForCharacter(A), bridges, 100));
      await repo.put(restoreJumpBridgeSet(ownerIdForCharacter(B), [], 200));
      await repo.put(restoreJumpBridgeSet(ownerIdForCharacter(C), bridges));
      const aMarker = {
        characterId: A,
        characterName: "Synthetic A",
        systemId: WEST,
        ansiblex: { bridges, lastVerifiedSyncAtMs: 100 },
      };
      const bMarker = {
        characterId: B,
        characterName: "Synthetic B",
        systemId: EAST,
        ansiblex: { bridges: [], lastVerifiedSyncAtMs: 200 },
      };
      const snapshot = async (
        headers: NonNullable<RequestInit["headers"]>,
        markers: AuthOnlineRosterLocationsResponse["markers"],
      ) => {
        const response = await request(path, { headers });
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        const body: unknown = await response.json();
        if (
          typeof body !== "object" ||
          body === null ||
          !("observedAt" in body) ||
          typeof body.observedAt !== "string"
        )
          throw new Error("Missing observation time in the fixture response");
        expect(Number.isFinite(Date.parse(body.observedAt))).toBe(true);
        expect(body).toEqual({ observedAt: body.observedAt, markers });
      };
      await snapshot(alpha, [aMarker, bMarker]);
      await snapshot(other, [{ characterId: C, characterName: "Synthetic C", systemId: WEST }]);
      expect((await request(locationPath(B), { headers: alpha })).status).toBe(403);
      expect((await request(locationPath(C), { headers: alpha })).status).toBe(403);

      // No location call or retained marker for an offline member or an online read failure.
      for (const online of [
        (id: number) => Promise.resolve(id !== B),
        (id: number) =>
          id === B ? Promise.reject(new Error("Private fixture failure")) : Promise.resolve(true),
      ]) {
        isOnline.mockImplementation(online);
        fetchSystemId.mockClear();
        await snapshot(alpha, [aMarker]);
        expect(fetchSystemId.mock.calls).toEqual([[A, "fixture-access-a"]]);
      }

      isOnline.mockResolvedValue(true);
      fetchSystemId.mockImplementation((id) =>
        Promise.resolve(id === A ? WEST : toSystemId(39_999_999)),
      );
      await snapshot(alpha, [aMarker]);
      fetchSystemId.mockImplementation((id) =>
        id === A ? Promise.resolve(WEST) : Promise.reject(new Error("Synthetic location failed")),
      );
      await snapshot(alpha, [aMarker]);

      // An upstream grant can narrow its scopes. This response and later reads omit it.
      const fixtureRefresh = refresh.getMockImplementation();
      if (fixtureRefresh === undefined) throw new Error("Missing synthetic token fixture");
      refresh.mockImplementation(async (token) => {
        const value = await fixtureRefresh(token);
        return value.characterId === B ? { ...value, scopes } : value;
      });
      fetchSystemId.mockClear();
      isOnline.mockClear();
      await snapshot(alpha, [aMarker]);
      expect(isOnline.mock.calls).toEqual([[A, "fixture-access-a"]]);
      expect(fetchSystemId.mock.calls).toEqual([[A, "fixture-access-a"]]);
      refresh.mockClear();
      await snapshot(alpha, [aMarker]);
      expect(refresh.mock.calls).toEqual([["fixture-refresh-a"]]);

      const accounts = new SqliteAccountRepository(db);
      const owner = await accounts.accountOf(A);
      if (owner === null) throw new Error("Missing synthetic A owner");
      for (let id = 1000; id < 1007; id += 1) await accounts.link(owner, toCharacterId(id));
      refresh.mockClear();
      const tooLarge = await request(path, { headers: alpha });
      expect(tooLarge.status).toBe(503);
      expect(tooLarge.headers.get("cache-control")).toBe("no-store");
      expect(refresh).not.toHaveBeenCalled();
    } finally {
      await close(server);
      db.close();
    }
  });

  it("keeps account-wide reads valid across character switches but never after logout", async () => {
    const db = new DatabaseSync(":memory:");
    const { container, fetchSystemId } = fixture(db, true);
    const waiting = deferred<undefined>();
    const finish = deferred<boolean>();
    const isOnline = vi.fn<GameClient["isOnline"]>((characterId) => {
      if (characterId !== A) return Promise.resolve(true);
      waiting.resolve(undefined);
      return finish.promise;
    });
    const server = createLocalAccountHost(container, {
      webUrl: WEB_ORIGIN,
      secureCookies: false,
      experimentalStaticUniverseMap: true,
      experimentalRosterOnline: { isOnline },
    });
    const logoutWaiting = deferred<undefined>();
    const logoutFinish = deferred<boolean>();
    try {
      const request = await listenLocally(server);
      const headers = { Cookie: await loginAs(request), Origin: WEB_ORIGIN };
      await addB(request, headers);
      const first = request(AUTH_ONLINE_ROSTER_LOCATIONS_PATH, { headers });
      await waiting.promise;
      await selectCharacter(request, headers, B, 0);
      finish.resolve(true);
      const result = await first;
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({
        markers: [
          { characterId: A, systemId: WEST },
          { characterId: B, systemId: EAST },
        ],
      });

      isOnline.mockImplementation((characterId) => {
        if (characterId !== A) return Promise.resolve(false);
        logoutWaiting.resolve(undefined);
        return logoutFinish.promise;
      });
      fetchSystemId.mockClear();
      const late = request(AUTH_ONLINE_ROSTER_LOCATIONS_PATH, { headers });
      await logoutWaiting.promise;
      expect((await request(AUTH_LOGOUT_PATH, { method: "DELETE", headers })).status).toBe(204);
      logoutFinish.resolve(true);
      const ended = await late;
      expect(ended.status).toBe(401);
      expect(ended.headers.get("cache-control")).toBe("no-store");
      expect(await ended.json()).toEqual({
        error: { code: "unauthorized", message: "Login required" },
      });
      expect(fetchSystemId).not.toHaveBeenCalled();
    } finally {
      finish.resolve(false);
      logoutFinish.resolve(false);
      await close(server);
      db.close();
    }
  });
});

describe("explicit automatic account Ansiblex", () => {
  const bridge = [{ systemId: WEST, name: "West Hub \u00bb East Hub" }];
  function automatic(find: AnsiblexSource["find"], nowMs = Date.now, enabled = true) {
    const db = new DatabaseSync(":memory:");
    const { container, refresh } = fixture(db);
    container.register(ANSIBLEX_SOURCE_TOKEN, { useValue: { find } });
    const server = createLocalAccountHost(container, {
      webUrl: WEB_ORIGIN,
      secureCookies: false,
      experimentalCharacterAnsiblex: true,
      ...(enabled ? { experimentalAutoAnsiblex: { nowMs } } : {}),
    });
    return { server, db, refresh, repository: new SqliteJumpBridgeSetRepository(db) };
  }
  const headersFor = (session: string) => ({ Cookie: session, Origin: WEB_ORIGIN });
  const kick = (request: LoopbackRequest, headers: Record<string, string>) =>
    request(LOCAL_AUTO_ANSIBLEX_SYNC_PATH, { method: "POST", headers });

  it("does not enable automation in the existing selected fixture by default", async () => {
    const find = vi.fn<AnsiblexSource["find"]>().mockResolvedValue(bridge);
    const { server, db } = automatic(find, Date.now, false);
    try {
      const request = await listenLocally(server);
      const headers = headersFor(await loginAs(request));
      expect((await kick(request, headers)).status).toBe(404);
      expect((await request(LOCAL_AUTO_ANSIBLEX_SYNC_PATH, { headers })).status).toBe(404);
      expect(await (await request(AUTH_ME_PATH, { headers })).json()).not.toHaveProperty(
        "autoAnsiblexAvailable",
      );
      expect(find).not.toHaveBeenCalled();
      expect((await request(jumpBridgesSyncPath(A), { method: "POST", headers })).status).toBe(200);
      expect(find).toHaveBeenCalledExactlyOnceWith(A, "fixture-access-a");
    } finally {
      await close(server);
      db.close();
    }
  });

  it("dedupes two authorized browsers and sequentially saves an unselected member's verified zero", async () => {
    let now = Date.now();
    const held = deferred<readonly (typeof bridge)[number][]>();
    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockImplementation((char) => (char === A ? held.promise : Promise.resolve([])));
    const { server, db, refresh, repository } = automatic(find, () => now);
    try {
      const request = await listenLocally(server);
      const first = headersFor(await loginAs(request));
      await addB(request, first);
      const second = headersFor(await loginAs(request));
      await loginAs(request, "c");
      const old = restoreJumpBridgeSet(ownerIdForCharacter(B), [{ from: WEST, to: EAST }], 100);
      await repository.put(old);
      expect((await request(AUTH_ME_PATH, { headers: first })).status).toBe(200);
      expect((await request(jumpBridgesPath(A), { headers: first })).status).toBe(200);
      const status = await request(LOCAL_AUTO_ANSIBLEX_SYNC_PATH, { headers: first });
      expect(status.status).toBe(200);
      expect(status.headers.get("cache-control")).toBe("no-store");
      expect(await status.json()).toEqual({
        characters: [
          {
            characterId: A,
            characterName: "Synthetic A",
            scopeAvailable: true,
            lastVerified: null,
          },
          {
            characterId: B,
            characterName: "Synthetic B",
            scopeAvailable: true,
            lastVerified: { at: new Date(100).toISOString(), bridgeCount: 1 },
          },
        ],
      });
      expect((await kick(request, { Origin: WEB_ORIGIN })).status).toBe(401);
      expect((await kick(request, { Cookie: first.Cookie })).status).toBe(403);
      expect(
        (
          await request(LOCAL_AUTO_ANSIBLEX_SYNC_PATH + "?characterId=103", {
            method: "POST",
            headers: first,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await request(LOCAL_AUTO_ANSIBLEX_SYNC_PATH, {
            method: "POST",
            headers: { ...first, "Content-Type": "application/json" },
            body: JSON.stringify({ characterId: C }),
          })
        ).status,
      ).toBe(400);
      expect(find).not.toHaveBeenCalled();

      const accepted = await kick(request, first);
      expect(accepted.status).toBe(202);
      expect(await accepted.json()).toBeNull();
      expect(accepted.headers.get("cache-control")).toBe("no-store");
      await vi.waitFor(() => {
        expect(find).toHaveBeenCalledExactlyOnceWith(A, "fixture-access-a");
      });
      expect((await kick(request, second)).status).toBe(202);
      expect((await kick(request, first)).status).toBe(202);
      expect(
        (await request(jumpBridgesSyncPath(A), { method: "POST", headers: first })).status,
      ).toBe(503);
      // Manual selection can change freely, even ABA, while the first auto search is held.
      await selectCharacter(request, first, B, 0);
      await selectCharacter(request, first, A, 1);
      expect(find).toHaveBeenCalledOnce();
      expect(await repository.get(ownerIdForCharacter(B))).toEqual(old);
      held.resolve(bridge);
      await vi.waitFor(async () => {
        expect(await repository.get(ownerIdForCharacter(A))).toMatchObject({
          bridges: [{ from: WEST, to: EAST }],
          lastVerifiedSyncAtMs: now,
        });
        expect(await repository.get(ownerIdForCharacter(B))).toMatchObject({
          bridges: [],
          lastVerifiedSyncAtMs: now,
        });
      });
      expect(find.mock.calls).toEqual([
        [A, "fixture-access-a"],
        [B, "fixture-access-b"],
      ]);
      expect(refresh.mock.calls).not.toContainEqual(["fixture-refresh-c"]);
      const successStatus = await request(LOCAL_AUTO_ANSIBLEX_SYNC_PATH, { headers: first });
      expect(await successStatus.json()).toMatchObject({
        characters: [
          { characterId: A, lastVerified: { bridgeCount: 1 } },
          { characterId: B, lastVerified: { bridgeCount: 0 } },
        ],
      });
      expect(await (await request(AUTH_ME_PATH, { headers: first })).json()).toMatchObject({
        autoAnsiblexAvailable: true,
      });
      expect(await repository.get(ownerIdForCharacter(C))).toBeNull();
      expect((await request(jumpBridgesPath(B), { headers: first })).status).toBe(403);

      await nextTurn();
      now += 31 * 60_000;
      expect((await kick(request, second)).status).toBe(202);
      await nextTurn();
      expect(find).toHaveBeenCalledTimes(2);

      now += (6 * 60 - 31) * 60_000;
      expect((await kick(request, second)).status).toBe(202);
      await vi.waitFor(async () => {
        expect(await repository.get(ownerIdForCharacter(B))).toMatchObject({
          bridges: [],
          lastVerifiedSyncAtMs: now,
        });
      });
      expect(find.mock.calls.slice(2)).toEqual([
        [A, "fixture-access-a"],
        [B, "fixture-access-b"],
      ]);
    } finally {
      held.resolve(bridge);
      await close(server);
      db.close();
    }
  });

  it("skips missing scope before refreshing and backs off failed verification without erasing a prior set", async () => {
    let now = Date.now();
    const find = vi
      .fn<AnsiblexSource["find"]>()
      .mockResolvedValueOnce([{ systemId: EAST, name: "West Hub \u00bb East Hub" }])
      .mockResolvedValue(bridge);
    const { server, db, refresh, repository } = automatic(find, () => now);
    try {
      const request = await listenLocally(server);
      const first = headersFor(await loginAs(request));
      await addB(request, first);
      db.prepare("UPDATE account_character_grants SET scopes_json = ? WHERE character_id = ?").run(
        JSON.stringify([ANSIBLEX_SCOPES[0]]),
        B,
      );
      const previous = restoreJumpBridgeSet(
        ownerIdForCharacter(A),
        [{ from: WEST, to: EAST }],
        100,
      );
      await repository.put(previous);
      expect((await kick(request, first)).status).toBe(202);
      await vi.waitFor(() => {
        expect(find).toHaveBeenCalledOnce();
      });
      await nextTurn();
      expect(await repository.get(ownerIdForCharacter(A))).toEqual(previous);
      const saved = await request(LOCAL_AUTO_ANSIBLEX_SYNC_PATH, { headers: first });
      expect(await saved.json()).toMatchObject({
        characters: [
          {
            characterId: A,
            scopeAvailable: true,
            lastVerified: { at: new Date(100).toISOString(), bridgeCount: 1 },
          },
          { characterId: B, scopeAvailable: false, lastVerified: null },
        ],
      });
      expect(refresh).toHaveBeenCalledExactlyOnceWith("fixture-refresh-a");
      now += 29 * 60_000;
      expect((await kick(request, first)).status).toBe(202);
      await nextTurn();
      expect(find).toHaveBeenCalledOnce();
      now += 60_000;
      expect((await kick(request, first)).status).toBe(202);
      await vi.waitFor(async () => {
        expect(await repository.get(ownerIdForCharacter(A))).toMatchObject({
          lastVerifiedSyncAtMs: now,
        });
      });
      expect(find.mock.calls).toEqual([
        [A, "fixture-access-a"],
        [A, "fixture-access-a"],
      ]);
      expect(await repository.get(ownerIdForCharacter(B))).toBeNull();
    } finally {
      await close(server);
      db.close();
    }
  });

  it.each(["logout", "scope"] as const)(
    "does not commit held data after %s changes authorization",
    async (change) => {
      const held = deferred<readonly (typeof bridge)[number][]>();
      const find = vi
        .fn<AnsiblexSource["find"]>()
        .mockImplementation((character) =>
          character === A ? held.promise : Promise.resolve(bridge),
        );
      const { server, db, repository } = automatic(find);
      try {
        const request = await listenLocally(server);
        const first = headersFor(await loginAs(request));
        await addB(request, first);
        const previous = restoreJumpBridgeSet(
          ownerIdForCharacter(A),
          [{ from: WEST, to: EAST }],
          100,
        );
        await repository.put(previous);
        expect((await kick(request, first)).status).toBe(202);
        await vi.waitFor(() => {
          expect(find).toHaveBeenCalledExactlyOnceWith(A, "fixture-access-a");
        });
        if (change === "logout") {
          expect(
            (await request(AUTH_LOGOUT_PATH, { method: "DELETE", headers: first })).status,
          ).toBe(204);
        } else {
          db.prepare(
            "UPDATE account_character_grants SET scopes_json = ? WHERE character_id = ?",
          ).run(JSON.stringify([ANSIBLEX_SCOPES[0]]), A);
        }
        held.resolve([]);
        await nextTurn();
        if (change === "scope") {
          await vi.waitFor(async () => {
            expect(await repository.get(ownerIdForCharacter(B))).toMatchObject({
              bridges: [{ from: WEST, to: EAST }],
            });
          });
        } else {
          expect(find).toHaveBeenCalledOnce();
          expect(await repository.get(ownerIdForCharacter(B))).toBeNull();
        }
        expect(await repository.get(ownerIdForCharacter(A))).toEqual(previous);
      } finally {
        held.resolve([]);
        await close(server);
        db.close();
      }
    },
  );
});
