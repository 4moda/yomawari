import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_ME_PATH,
  AUTH_ROSTER_PATH,
  AUTH_SELECT_CHARACTER_PATH,
} from "@yomawari/shared/auth";
import { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import { createSolarSystem } from "@yomawari/shared/domain/cartography/solar-system.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { jumpBridgesPath, jumpBridgesSyncPath } from "@yomawari/shared/jump-bridges";
import { locationPath } from "@yomawari/shared/location";
import { settingsPath } from "@yomawari/shared/settings";
import {
  ANSIBLEX_SCOPES,
  ANSIBLEX_SOURCE_TOKEN,
} from "./application/cartography/ansiblex-source.port";
import { JUMP_GRAPH_TOKEN } from "./application/cartography/star-map.port";
import { EVE_SSO_TOKEN } from "./application/identity/eve-sso.port";
import { SESSION_SECRETS_TOKEN } from "./application/identity/session-secrets.port";
import {
  GET_PLAYER_LOCATION_USECASE_TOKEN,
  GetPlayerLocationUseCase,
} from "./application/location/get-player-location.usecase";
import { ESI_SCOPE_READ_LOCATION } from "./application/location/location-source.port";
import { registerSqliteStorage } from "./composition/sqlite.registry";
import { Container } from "./di/container";
import { NodeSessionSecrets } from "./infrastructure/identity/session-secrets.client";
import { createLocalAccountHost } from "./local-account-core";

const WEB_ORIGIN = "http://127.0.0.1:4173";
const A = toCharacterId(101);
const B = toCharacterId(102);
const WEST = toSystemId(30_000_011);
const EAST = toSystemId(30_000_012);
const scopes = [...ANSIBLEX_SCOPES, ESI_SCOPE_READ_LOCATION];

function cookie(response: Response, name: string): string {
  const found = response.headers.getSetCookie().find((value) => value.startsWith(name + "="));
  if (!found) throw new Error("Missing fixture cookie");
  return found.split(";")[0] ?? "";
}

function fixture(db: DatabaseSync) {
  // Deliberately no normal core registry and no Feed/Intel/standing/game/WS dependencies.
  const container = new Container();
  registerSqliteStorage(container, db);
  container.register(SESSION_SECRETS_TOKEN, { useValue: new NodeSessionSecrets() });
  let sequence = 0;
  const revoke = vi.fn(() => Promise.resolve());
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
        if ((code !== "a" && code !== "b") || verifier !== "fake-pkce")
          throw new Error("Unknown synthetic authorization");
        return Promise.resolve({
          characterId: code === "a" ? A : B,
          characterName: code === "a" ? "Synthetic A" : "Synthetic B",
          scopes,
          refreshToken: "fixture-refresh-" + code,
        });
      },
      refresh(token) {
        if (token !== "fixture-refresh-a" && token !== "fixture-refresh-b")
          throw new Error("Unknown synthetic grant");
        const isA = token === "fixture-refresh-a";
        return Promise.resolve({
          characterId: isA ? A : B,
          accessToken: isA ? "fixture-access-a" : "fixture-access-b",
          expiresAt: new Date(Date.now() + 60_000),
          refreshToken: null,
          scopes,
        });
      },
      revoke,
    },
  });
  const location = new GetPlayerLocationUseCase({
    fetchSystemId(character, token) {
      if (character === A && token === "fixture-access-a") return Promise.resolve(WEST);
      if (character === B && token === "fixture-access-b") return Promise.resolve(EAST);
      throw new Error("Synthetic selection and grant disagree");
    },
  });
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
  return { container, revoke };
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
    });
    try {
      expect(server.listening).toBe(false);
      expect(server.listenerCount("upgrade")).toBe(0);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing loopback port");
      const base = "http://127.0.0.1:" + String(address.port);
      const request = (path: string, options?: RequestInit) => {
        const headers = new Headers(options?.headers);
        headers.set("Connection", "close");
        return fetch(base + path, { ...options, redirect: "manual", headers });
      };
      const login = await request(AUTH_LOGIN_PATH);
      expect(login.status).toBe(302);
      const pendingState = new URL(login.headers.get("location") ?? "").searchParams.get("state");
      const callback = await request(`${AUTH_CALLBACK_PATH}?code=a&state=${pendingState ?? ""}`, {
        headers: { Cookie: cookie(login, "yomawari_login") },
      });
      expect(callback.status).toBe(302);
      expect(callback.headers.get("location")).toBe(WEB_ORIGIN + "/");
      const session = cookie(callback, "yomawari_session");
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
      expect(
        linked.headers.getSetCookie().every((line) => !line.startsWith("yomawari_session=")),
      ).toBe(true);
      const selected = await request(AUTH_SELECT_CHARACTER_PATH, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: B, generation: 0 }),
      });
      expect(selected.status).toBe(204);
      expect(selected.headers.getSetCookie()).toEqual([]);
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
        ["GET", "/api/v1/systems"],
        ["GET", "/api/v1/systems/30000011/neighborhood"],
        ["GET", "/api/v1/system-activities"],
        ["GET", "/api/v1/sovereignties"],
        ["GET", "/universe.json"],
        ["GET", "/killmails/latest.json"],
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
      if (server.listening)
        await new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        });
      db.close();
    }
  });
});
