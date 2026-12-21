import { gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  AUTH_ROSTER_PATH,
  AUTH_SELECT_CHARACTER_PATH,
} from "@yomawari/shared/auth";
import { createSettings } from "@yomawari/shared/domain/identity/settings.entity";
import { createContactList } from "@yomawari/shared/domain/diplomacy/contact-list.entity";
import {
  CONTACTS_SOURCE_TOKEN,
  ESI_SCOPE_CHAR_CONTACTS,
  type ContactsSource,
} from "./application/diplomacy/contacts-source.port";
import {
  ownerIdForCharacter,
  toOwnerId,
} from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { jumpBridgesPath, jumpBridgesSyncPath } from "@yomawari/shared/jump-bridges";
import type { UniverseSystem } from "@yomawari/shared/universe";
import {
  ANSIBLEX_SCOPES,
  ANSIBLEX_SOURCE_TOKEN,
  type AnsiblexSource,
} from "./application/cartography/ansiblex-source.port";
import { settingsPath, type SettingsDto } from "@yomawari/shared/settings";
import { SqliteSettingsRepository } from "./infrastructure/identity/settings/sqlite-settings.repository";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { EveSso } from "./application/identity/eve-sso.port";
import { createApiContainer } from "./composition-root";
import { registerSqliteStorage } from "./composition/sqlite.registry";
import { loadStarMap } from "./infrastructure/cartography/star-map.loader";
import { createLocalApp, openLocalFeed } from "./local-composition-root";

import { locationPath } from "@yomawari/shared/location";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  ESI_SCOPE_READ_LOCATION,
  LOCATION_SOURCE_TOKEN,
  type LocationSource,
} from "./application/location/location-source.port";
import { createLocalAccountSwitchFixture } from "./local-account-switch.fixture";

const WEB = "http://127.0.0.1:4173";
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0).reverse()) close();
});

const WEST = 30_000_010;
const EAST = 30_000_020;
const RELAY = 30_000_030;
const westStructure = { systemId: WEST, name: "West Hub » Relay Hub - Fixture" };
const eastStructure = { systemId: EAST, name: "East Hub » Relay Hub - Fixture" };
const changedStructure = { systemId: WEST, name: "West Hub » East Hub - Fixture" };

function ansiblexSystem(id: number, name: string): UniverseSystem {
  return {
    id,
    name,
    regionId: 1,
    constellationId: 1,
    securityStatus: -0.1,
    securityBand: "null",
    position: { x: 0, y: 0, z: 0 },
    position2D: { x: 0, y: 0 },
    universeMap: null,
  };
}

function setup(
  enabled:
    boolean | "switch" | "switch-settings" | "switch-ansiblex" | "switch-full" | "ordinary" = true,
  dbPath = ":memory:",
) {
  const db = new DatabaseSync(dbPath);
  cleanups.push(() => {
    db.close();
  });
  const ansiblexEnabled = enabled === "switch-ansiblex" || enabled === "switch-full";
  const settingsEnabled = enabled === "switch-settings" || enabled === "switch-full";
  const ordinary = enabled === "ordinary";
  const revoke = vi.fn<EveSso["revoke"]>().mockResolvedValue(undefined);
  const scopes = (id: number) =>
    (ansiblexEnabled || ordinary) && id !== 201
      ? [
          ESI_SCOPE_READ_LOCATION,
          ...(ordinary ? [ESI_SCOPE_CHAR_CONTACTS] : []),
          ...ANSIBLEX_SCOPES,
        ]
      : [ESI_SCOPE_READ_LOCATION];
  const findAnsiblex = vi.fn<AnsiblexSource["find"]>((id, token) => {
    if (id === 101 && token === "fake-access-101") return Promise.resolve([westStructure]);
    if (id === 102 && token === "fake-access-102") return Promise.resolve([eastStructure]);
    return Promise.reject(new Error("Unexpected fake Ansiblex authorization"));
  });
  let attempts = 0;
  const exchangeCode = vi.fn<EveSso["exchangeCode"]>((code, verifier) => {
    if (verifier !== "fake-verifier" || !["alpha", "bravo", "other"].includes(code)) {
      return Promise.reject(new Error("Rejected fake SSO"));
    }
    const id = code === "alpha" ? 101 : code === "bravo" ? 102 : 201;
    return Promise.resolve({
      characterId: toCharacterId(id),
      characterName: code,
      characterOwnerHash: `fake-owner-${String(id)}`,
      scopes: scopes(id),
      refreshToken: `fake-refresh-${String(id)}`,
    });
  });
  const refresh = vi.fn<EveSso["refresh"]>((token) => {
    const id = Number(token.replace("fake-refresh-", ""));
    return Promise.resolve({
      characterId: toCharacterId(id),
      accessToken: `fake-access-${String(id)}`,
      characterOwnerHash: `fake-owner-${String(id)}`,
      scopes: scopes(id),
      expiresAt: new Date(Date.now() + (ordinary ? 600_000 : 60_000)),
      refreshToken: null,
    });
  });
  const fetchSystemId = vi.fn<LocationSource["fetchSystemId"]>((id, token) =>
    token === `fake-access-${String(id)}`
      ? Promise.resolve(toSystemId(30_000_000 + id))
      : Promise.reject(new Error("fake location credential mismatch")),
  );
  const contactLists = [
    createContactList("character", [{ targetKind: "character", targetId: 501, standing: -5 }]),
  ];
  const fetchContacts = vi.fn<ContactsSource["fetchContacts"]>().mockResolvedValue(contactLists);
  const sso: EveSso = {
    startLogin() {
      const state = `state${String(++attempts)}`;
      return {
        url: `https://sso.example.test/?state=${state}`,
        state,
        codeVerifier: "fake-verifier",
      };
    },
    exchangeCode,
    refresh,
    revoke,
  };
  const options = {
    registerStorage: (container: Parameters<typeof registerSqliteStorage>[0]) => {
      registerSqliteStorage(container, db);
    },
    sso,
    webUrl: WEB,
    secureCookies: false,
    ...(enabled === true ? { experimentalAccountRoster: true as const } : {}),
    ...(ordinary ? { ordinaryLocalAccount: true as const } : {}),
  };
  const starMap = loadStarMap({
    formatVersion: 2,
    sde: { buildNumber: 1, releaseDate: "2026-01-01T00:00:00Z" },
    universeMapBox: { width: 1, height: 1 },
    regions: [],
    constellations: [],
    systems:
      ansiblexEnabled || ordinary
        ? [
            ansiblexSystem(WEST, "West Hub"),
            ansiblexSystem(EAST, "East Hub"),
            ansiblexSystem(RELAY, "Relay Hub"),
          ]
        : [],
    stargates: [],
  });
  const container = createApiContainer(starMap, options);
  const feed = openLocalFeed(container, null);
  cleanups.push(() => {
    feed.state.close();
  });
  container.register(LOCATION_SOURCE_TOKEN, { useValue: { fetchSystemId } });
  container.register(ANSIBLEX_SOURCE_TOKEN, { useValue: { find: findAnsiblex } });
  if (ordinary) {
    container.register(CONTACTS_SOURCE_TOKEN, {
      useValue: {
        fetchAffiliation: () => Promise.resolve({ corporationId: null, allianceId: null }),
        fetchContacts,
      },
    });
  }
  if (enabled === "switch" || settingsEnabled || ansiblexEnabled) {
    const withoutSettings = createLocalAccountSwitchFixture(container, options);
    const app =
      settingsEnabled || ansiblexEnabled
        ? createLocalAccountSwitchFixture(container, {
            ...options,
            ...(settingsEnabled ? { experimentalSharedSettings: true as const } : {}),
            ...(ansiblexEnabled ? { experimentalCharacterAnsiblex: true as const } : {}),
          })
        : withoutSettings;
    const legacy = createLocalApp(container, options);
    cleanups.push(() => {
      legacy.close();
    });
    return {
      app,
      contactLists,
      fetchContacts,
      exchangeCode,
      revoke,
      refresh,
      fetchSystemId,
      db,
      legacy: legacy.app,
      withoutSettings,
      findAnsiblex,
    };
  }
  const local = createLocalApp(container, options);
  cleanups.push(() => {
    local.close();
  });
  return {
    app: local.app,
    contactLists,
    fetchContacts,
    exchangeCode,
    revoke,
    refresh,
    fetchSystemId,
    db,
    legacy: local.app,
    withoutSettings: local.app,
    findAnsiblex,
  };
}

type App = ReturnType<typeof setup>["app"];

function cookie(response: Response, name: string): string {
  const line = response.headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`));
  if (!line) throw new Error("Missing expected test cookie");
  return line.split(";")[0] ?? "";
}

async function loginCallback(app: App, code: string, existing?: string): Promise<Response> {
  const start = await app.request(AUTH_LOGIN_PATH);
  const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");
  return app.request(`${AUTH_CALLBACK_PATH}?code=${code}&state=${state ?? ""}`, {
    headers: { Cookie: [cookie(start, "yomawari_login"), existing].filter(Boolean).join("; ") },
  });
}

async function login(app: App, code: string, existing?: string): Promise<string> {
  const callback = await loginCallback(app, code, existing);
  expect(callback.status).toBe(302);
  return cookie(callback, "yomawari_session");
}

async function add(app: App, session: string, setup = false) {
  const start = await app.request(setup ? `${AUTH_ROSTER_PATH}?setup=1` : AUTH_ROSTER_PATH, {
    method: "POST",
    headers: { Cookie: session, Origin: WEB },
  });
  expect(start.status).toBe(202);
  expect(start.headers.get("cache-control")).toBe("no-store");
  const body: unknown = await start.json();
  if (
    typeof body !== "object" ||
    body === null ||
    !("redirect" in body) ||
    typeof body.redirect !== "string"
  ) {
    throw new Error("Missing Add redirect");
  }
  expect(body).toEqual({ redirect: body.redirect });
  const url = new URL(body.redirect);
  const state = url.searchParams.get("state");
  if (!state) throw new Error("Missing fake add state");
  expect(state).toMatch(/^add\./);
  return { state, marker: cookie(start, "yomawari_add_character") };
}

describe("opt-in local account roster HTTP", () => {
  it("keeps default login and leaves the roster route disabled", async () => {
    const { app } = setup(false);
    const session = await login(app, "alpha");
    expect((await app.request(AUTH_ROSTER_PATH, { headers: { Cookie: session } })).status).toBe(
      404,
    );
    expect((await app.request(AUTH_ME_PATH, { headers: { Cookie: session } })).status).toBe(200);
  });

  it("adds a verified second character without rotating the active cookie or exposing credentials", async () => {
    const { app, exchangeCode } = setup();
    const alpha = await login(app, "alpha");
    const other = await login(app, "other");
    const attempt = await add(app, alpha);
    const callback = await app.request(`${AUTH_CALLBACK_PATH}?state=${attempt.state}&code=bravo`, {
      headers: { Cookie: `${alpha}; ${attempt.marker}` },
    });
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe(`${WEB}/`);
    expect(
      callback.headers.getSetCookie().some((value) => value.startsWith("yomawari_session=")),
    ).toBe(false);

    const roster = await app.request(AUTH_ROSTER_PATH, { headers: { Cookie: alpha } });
    expect(roster.headers.get("cache-control")).toBe("no-store");
    expect(await roster.json()).toEqual({
      activeCharacterId: 101,
      characters: [
        { characterId: 101, characterName: "alpha" },
        { characterId: 102, characterName: "bravo" },
      ],
    });
    const me = await app.request(AUTH_ME_PATH, { headers: { Cookie: alpha } });
    expect(await me.json()).toMatchObject({ session: { characterId: 101 } });

    const secondRoster = await app.request(AUTH_ROSTER_PATH, { headers: { Cookie: other } });
    expect(await secondRoster.json()).toEqual({
      activeCharacterId: 201,
      characters: [{ characterId: 201, characterName: "other" }],
    });
    expect(exchangeCode).toHaveBeenCalledTimes(3);
  });

  it.each([true, "switch"] as const)(
    "preserves the prior browser when verified local membership cannot be proved (%s)",
    async (mode) => {
      const { app, exchangeCode, db } = setup(mode);
      const alpha = await login(app, "alpha");
      await linkCharacter(app, alpha);
      const original = {
        characterId: toCharacterId(102),
        characterName: "bravo",
        scopes: [ESI_SCOPE_READ_LOCATION],
        refreshToken: "fake-refresh-102",
      };
      const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        for (const received of [
          original,
          { ...original, characterOwnerHash: "fake-changed-bravo" },
        ]) {
          exchangeCode.mockResolvedValueOnce(received);
          const callback = await loginCallback(app, "bravo", alpha);
          expect(callback.headers.get("location")).toBe(`${WEB}/?login=failed`);
          expect(
            callback.headers.getSetCookie().some((line) => line.startsWith("yomawari_session=")),
          ).toBe(false);
        }
        const me = await app.request(AUTH_ME_PATH, { headers: { Cookie: alpha } });
        expect(await me.json()).toMatchObject({
          session: { characterId: 101 },
          rosterAvailable: true,
        });
        const roster = await app.request(AUTH_ROSTER_PATH, { headers: { Cookie: alpha } });
        expect(await roster.json()).toEqual({
          activeCharacterId: 101,
          characters: [
            { characterId: 101, characterName: "alpha" },
            { characterId: 102, characterName: "bravo" },
          ],
        });
        expect(db.prepare("SELECT count(*) AS count FROM account_sessions").get()).toEqual({
          count: 1,
        });
        expect(JSON.stringify(log.mock.calls)).not.toContain("fake-changed-bravo");
        const bravo = await login(app, "bravo");
        expect(
          await (await app.request(AUTH_ME_PATH, { headers: { Cookie: bravo } })).json(),
        ).toMatchObject({
          session: { characterId: 102 },
          rosterAvailable: true,
        });
      } finally {
        log.mockRestore();
      }
    },
  );

  it("refuses cross-origin and unbound initiation and never treats wrong, empty or replayed Add callbacks as login", async () => {
    const { app, exchangeCode } = setup();
    const alpha = await login(app, "alpha");
    const other = await login(app, "other");
    expect(
      (await app.request(AUTH_ROSTER_PATH, { method: "POST", headers: { Origin: WEB } })).status,
    ).toBe(401);
    expect(
      (
        await app.request(AUTH_ROSTER_PATH, {
          method: "POST",
          headers: { Origin: "https://other.example.test", Cookie: alpha },
        })
      ).status,
    ).toBe(403);
    expect(
      (await app.request(AUTH_ROSTER_PATH, { method: "POST", headers: { Cookie: alpha } })).status,
    ).toBe(403);
    const attempt = await add(app, alpha);
    const callbackPath = `${AUTH_CALLBACK_PATH}?state=${attempt.state}&code=bravo`;
    const wrong = await app.request(callbackPath, {
      headers: { Cookie: `${other}; ${attempt.marker}` },
    });
    const empty = await app.request(AUTH_CALLBACK_PATH, {
      headers: { Cookie: `${alpha}; ${attempt.marker}` },
    });
    for (const rejected of [wrong, empty]) {
      expect(rejected.headers.get("location")).toBe(`${WEB}/?addCharacter=failed`);
      expect(
        rejected.headers
          .getSetCookie()
          .every((value) => value.startsWith("yomawari_add_character=")),
      ).toBe(true);
    }
    expect(exchangeCode).toHaveBeenCalledTimes(2);
    expect(
      (await app.request(callbackPath, { headers: { Cookie: alpha } })).headers.get("location"),
    ).toBe(`${WEB}/`);
    const replay = await app.request(callbackPath, { headers: { Cookie: alpha } });
    expect(replay.headers.get("location")).toBe(`${WEB}/?addCharacter=failed`);
    expect(exchangeCode).toHaveBeenCalledTimes(3);
  });

  it("invalidates pending Add on verified login replacement or browser logout", async () => {
    const { app, exchangeCode } = setup();
    const alpha = await login(app, "alpha");
    const pending = await add(app, alpha);
    const replacement = await login(app, "alpha", alpha);
    const old = await app.request(`${AUTH_CALLBACK_PATH}?state=${pending.state}&code=bravo`, {
      headers: { Cookie: replacement },
    });
    expect(old.headers.get("location")).toBe(`${WEB}/?addCharacter=failed`);

    const pending2 = await add(app, replacement);
    expect(
      (
        await app.request(AUTH_LOGOUT_PATH, {
          method: "DELETE",
          headers: { Cookie: replacement, Origin: WEB },
        })
      ).status,
    ).toBe(204);
    const loggedOut = await app.request(
      `${AUTH_CALLBACK_PATH}?state=${pending2.state}&code=bravo`,
      { headers: { Cookie: replacement } },
    );
    expect(loggedOut.headers.get("location")).toBe(`${WEB}/?addCharacter=failed`);
    expect(exchangeCode).toHaveBeenCalledTimes(2);
  });
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {
    throw new Error("Missing test resolver");
  };
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

function select(app: App, session: string, characterId: number, generation: number, origin = WEB) {
  return app.request(AUTH_SELECT_CHARACTER_PATH, {
    method: "POST",
    headers: { Cookie: session, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ characterId, generation }),
  });
}

function location(app: App, session: string, characterId: number) {
  return app.request(locationPath(toCharacterId(characterId)), { headers: { Cookie: session } });
}

async function linkCharacter(app: App, session: string, code = "bravo") {
  const attempt = await add(app, session);
  const response = await app.request(`${AUTH_CALLBACK_PATH}?state=${attempt.state}&code=${code}`, {
    headers: { Cookie: `${session}; ${attempt.marker}` },
  });
  expect(response.headers.get("location")).toBe(`${WEB}/`);
  expect(response.headers.getSetCookie()).toHaveLength(1);
}

describe("local-only canonical switch fixture HTTP", () => {
  it("uses only canonical credentials for A to B to A on one stable cookie", async () => {
    const { app, db, refresh, fetchSystemId } = setup("switch");
    const alpha = await login(app, "alpha");
    await linkCharacter(app, alpha);
    expect(db.prepare("SELECT count(*) AS count FROM sessions").get()).toMatchObject({ count: 0 });
    expect(
      db.prepare("SELECT count(*) AS count FROM account_character_grants").get(),
    ).toMatchObject({ count: 2 });

    const firstMe = await app.request(AUTH_ME_PATH, { headers: { Cookie: alpha } });
    expect(await firstMe.json()).toMatchObject({
      session: { characterId: 101 },
      selectionGeneration: 0,
    });
    expect(await (await location(app, alpha, 101)).json()).toEqual({ systemId: 30_000_101 });
    const changed = await select(app, alpha, 102, 0);
    expect(changed.status).toBe(204);
    expect(changed.headers.getSetCookie()).toEqual([]);
    expect((await location(app, alpha, 101)).status).toBe(403);
    const b = await location(app, alpha, 102);
    expect(b.headers.get("cache-control")).toBe("no-store");
    expect(await b.json()).toEqual({ systemId: 30_000_102 });
    const roster = await app.request(AUTH_ROSTER_PATH, { headers: { Cookie: alpha } });
    expect(await roster.json()).toEqual({
      activeCharacterId: 102,
      characters: [
        { characterId: 101, characterName: "alpha" },
        { characterId: 102, characterName: "bravo" },
      ],
    });
    const me = await app.request(AUTH_ME_PATH, { headers: { Cookie: alpha } });
    const body: unknown = await me.json();
    expect(body).toMatchObject({
      session: { characterId: 102, characterName: "bravo" },
      selectionGeneration: 1,
    });
    expect(JSON.stringify(body)).not.toMatch(/token|fake-|eventStream/);
    expect((await select(app, alpha, 101, 1)).status).toBe(204);
    expect(await (await location(app, alpha, 101)).json()).toEqual({ systemId: 30_000_101 });
    expect(refresh.mock.calls).toEqual([
      ["fake-refresh-101"],
      ["fake-refresh-102"],
      ["fake-refresh-101"],
    ]);
    expect(fetchSystemId.mock.calls).toEqual([
      [101, "fake-access-101"],
      [102, "fake-access-102"],
      [101, "fake-access-101"],
    ]);
  });

  it("does not recognize legacy cookies or fall back to unconverted protected routes", async () => {
    const { app, db, legacy, fetchSystemId } = setup("switch");
    const legacyCookie = await login(legacy, "other");
    expect(
      await (await app.request(AUTH_ME_PATH, { headers: { Cookie: legacyCookie } })).json(),
    ).toEqual({ loginAvailable: true, session: null });
    const alpha = await login(app, "alpha");
    await linkCharacter(app, alpha);
    const other = await login(app, "other");
    expect((await select(app, alpha, 102, 0, "https://wrong.example.test")).status).toBe(403);
    expect((await select(app, other, 102, 0)).status).toBe(403);
    expect((await select(app, alpha, 102, 1)).status).toBe(409);
    db.prepare(
      "UPDATE account_character_grants SET protected_refresh_token = NULL WHERE character_id = 102",
    ).run();
    expect((await select(app, alpha, 102, 0)).status).toBe(403);
    for (const path of [
      "/api/v1/characters/101/settings",
      "/api/v1/characters/101/contact-lists",
      "/api/v1/characters/101/jump-bridges",
      "/api/v1/characters/101/online-status",
      "/?v=1&ticket=not-issued",
      "/killmails/latest.json",
    ]) {
      expect(
        (await app.request(path, { headers: { Cookie: alpha, Upgrade: "websocket" } })).status,
      ).toBe(404);
    }
    expect((await select(legacy, legacyCookie, 201, 0)).status).toBe(404);
    db.prepare("UPDATE account_sessions SET expires_at_ms = 0").run();
    expect((await select(app, alpha, 101, 0)).status).toBe(401);
    expect(fetchSystemId).not.toHaveBeenCalled();
  });

  it("seeds from a fresh verified grant, not a prior legacy cookie or its refresh token", async () => {
    const { app, legacy, refresh, exchangeCode, db } = setup("switch");
    const oldCookie = await login(legacy, "alpha");
    exchangeCode.mockResolvedValueOnce({
      characterId: toCharacterId(101),
      characterName: "alpha",
      scopes: [ESI_SCOPE_READ_LOCATION],
      refreshToken: "fresh-verified-grant",
      characterOwnerHash: "fake-owner-101",
    });
    const freshCookie = await login(app, "alpha", oldCookie);
    expect(freshCookie).not.toBe(oldCookie);
    expect((await location(app, oldCookie, 101)).status).toBe(401);
    refresh.mockImplementationOnce((token) => {
      if (token !== "fresh-verified-grant") throw new Error("Unexpected old fake credential");
      return Promise.resolve({
        characterId: toCharacterId(101),
        accessToken: "fake-access-101",
        characterOwnerHash: "fake-owner-101",
        scopes: [ESI_SCOPE_READ_LOCATION],
        expiresAt: new Date(Date.now() + 60_000),
        refreshToken: null,
      });
    });
    expect(await (await location(app, freshCookie, 101)).json()).toEqual({ systemId: 30_000_101 });
    expect(refresh.mock.calls).toEqual([["fresh-verified-grant"]]);
    expect(db.prepare("SELECT count(*) AS count FROM sessions").get()).toMatchObject({ count: 1 });
  });

  it("shares ownership but not selection across distinct browser cookies", async () => {
    const { app, db } = setup("switch");
    const alpha = await login(app, "alpha");
    await linkCharacter(app, alpha);
    const bravo = await login(app, "bravo");
    expect(bravo).not.toBe(alpha);
    expect(db.prepare("SELECT count(*) AS count FROM accounts").get()).toMatchObject({ count: 1 });
    expect((await select(app, alpha, 101, 0)).status).toBe(204); // no-op doesn't advance generation
    expect((await select(app, alpha, 102, 0)).status).toBe(204);
    expect((await select(app, bravo, 101, 0)).status).toBe(204);
    expect(await (await location(app, alpha, 102)).json()).toEqual({ systemId: 30_000_102 });
    expect(await (await location(app, bravo, 101)).json()).toEqual({ systemId: 30_000_101 });
    const replacement = await login(app, "alpha", alpha);
    expect((await location(app, alpha, 102)).status).toBe(401);
    expect(await (await location(app, replacement, 101)).json()).toEqual({ systemId: 30_000_101 });
    expect(await (await location(app, bravo, 101)).json()).toEqual({ systemId: 30_000_101 });
  });

  it("validates state before exchange and rolls the whole verified-login write back on failure", async () => {
    const { app, db, exchangeCode } = setup("switch");
    const start = await app.request(AUTH_LOGIN_PATH);
    const loginCookie = cookie(start, "yomawari_login");
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const invalid = await app.request(`${AUTH_CALLBACK_PATH}?code=alpha&state=wrong`, {
      headers: { Cookie: loginCookie },
    });
    expect(invalid.headers.get("location")).toBe(`${WEB}/?login=failed`);
    expect(exchangeCode).not.toHaveBeenCalled();
    db.exec(`CREATE TRIGGER refuse_selection BEFORE INSERT ON account_session_selections
      BEGIN SELECT RAISE(ABORT, 'fixture persistence failure'); END`);
    const rejected = await app.request(`${AUTH_CALLBACK_PATH}?code=alpha&state=${state}`, {
      headers: { Cookie: loginCookie },
    });
    expect(rejected.headers.get("location")).toBe(`${WEB}/?login=failed`);
    expect(
      rejected.headers.getSetCookie().some((line) => line.startsWith("yomawari_session=")),
    ).toBe(false);
    expect(exchangeCode).toHaveBeenCalledWith("alpha", "fake-verifier");
    expect(
      db
        .prepare(
          `SELECT
      (SELECT count(*) FROM accounts) AS owners,
      (SELECT count(*) FROM account_character_claims) AS claims,
      (SELECT count(*) FROM account_character_grants) AS grants,
      (SELECT count(*) FROM account_sessions) AS bindings`,
        )
        .get(),
    ).toMatchObject({ owners: 0, claims: 0, grants: 0, bindings: 0 });
  });

  it("does not deliver an A response after switching A to B and back while location waits", async () => {
    const { app, fetchSystemId } = setup("switch");
    const alpha = await login(app, "alpha");
    await linkCharacter(app, alpha);
    const started = deferred<undefined>();
    const result = deferred<Awaited<ReturnType<LocationSource["fetchSystemId"]>>>();
    fetchSystemId.mockImplementationOnce(() => {
      started.resolve(undefined);
      return result.promise;
    });
    const pending = location(app, alpha, 101);
    await started.promise;
    expect((await select(app, alpha, 102, 0)).status).toBe(204);
    expect((await select(app, alpha, 101, 1)).status).toBe(204);
    result.resolve(toSystemId(30_000_101));
    const stale = await pending;
    expect(stale.status).toBe(409);
    expect(await stale.json()).not.toHaveProperty("systemId");
    expect(await (await location(app, alpha, 101)).json()).toEqual({ systemId: 30_000_101 });
  });

  it("discards a refreshed token on logout before calling Location", async () => {
    const { app, refresh, fetchSystemId } = setup("switch");
    const alpha = await login(app, "alpha");
    const started = deferred<undefined>();
    const result = deferred<Awaited<ReturnType<EveSso["refresh"]>>>();
    refresh.mockImplementationOnce(() => {
      started.resolve(undefined);
      return result.promise;
    });
    const pending = location(app, alpha, 101);
    await started.promise;
    const logout = await app.request(AUTH_LOGOUT_PATH, {
      method: "DELETE",
      headers: { Cookie: alpha, Origin: WEB },
    });
    expect(logout.status).toBe(204);
    result.resolve({
      characterId: toCharacterId(101),
      accessToken: "fake-access-101",
      scopes: [ESI_SCOPE_READ_LOCATION],
      expiresAt: new Date(Date.now() + 60_000),
      refreshToken: "fake-rotation-101",
      characterOwnerHash: "fake-owner-101",
    });
    expect((await pending).status).toBe(409);
    expect(fetchSystemId).not.toHaveBeenCalled();
    expect((await location(app, alpha, 101)).status).toBe(401);
  });
});

const defaultDto: SettingsDto = {
  intelChannels: [],
  watchRange: 2,
  locale: "en",
  reportMinutes: 10,
  alertJumps: 5,
  alertSound: true,
};
const bravoLegacy: SettingsDto = { ...defaultDto, intelChannels: ["Bravo legacy"], watchRange: 7 };
const alphaLegacy: SettingsDto = { ...defaultDto, intelChannels: ["Alpha legacy"], watchRange: 1 };
const changedDto: SettingsDto = { ...defaultDto, intelChannels: ["Shared update"], watchRange: 3 };

function settingsGet(app: App, browser: string, characterId: number) {
  return app.request(settingsPath(characterId), { headers: { Cookie: browser } });
}

function settingsPut(
  app: App,
  browser: string,
  characterId: number,
  value: unknown,
  origin: string | null = WEB,
) {
  return app.request(settingsPath(characterId), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Cookie: browser,
      ...(origin === null ? {} : { Origin: origin }),
    },
    body: JSON.stringify(value),
  });
}

function legacySettings(db: DatabaseSync) {
  return db
    .prepare(
      "SELECT id, shape, body, expires_at FROM settings WHERE id LIKE 'character:%' ORDER BY id",
    )
    .all();
}

describe("normal local host with explicit account setup", () => {
  async function finishSetup(
    app: App,
    browser: string,
    code: string,
    attempt: Awaited<ReturnType<typeof add>>,
  ) {
    return app.request(`${AUTH_CALLBACK_PATH}?state=${attempt.state}&code=${code}`, {
      headers: { Cookie: `${browser}; ${attempt.marker}` },
    });
  }

  it("keeps the normal shell and durable shared settings, but separate character grants and browser sessions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yomawari-ordinary-"));
    const dbPath = join(dir, "account.sqlite");
    cleanups.push(() => {
      unlinkSync(dbPath);
      rmdirSync(dir);
    });
    const { app, db, findAnsiblex, refresh, revoke } = setup("ordinary", dbPath);
    const oldA = await login(app, "alpha");
    const oldB = await login(app, "bravo");
    const me = async (session: string, server = app): Promise<unknown> =>
      (await server.request(AUTH_ME_PATH, { headers: { Cookie: session } })).json();
    expect(await me(oldA)).toMatchObject({
      session: { characterId: 101 },
      accountSetupAvailable: true,
      eventStream: null,
    });
    expect(await me(oldA)).not.toHaveProperty("selectionGeneration");
    expect((await settingsPut(app, oldA, 101, alphaLegacy)).status).toBe(200);
    expect((await settingsPut(app, oldB, 102, bravoLegacy)).status).toBe(200);
    const originals = legacySettings(db);

    expect(
      (
        await app.request(AUTH_ROSTER_PATH, {
          method: "POST",
          headers: { Cookie: oldA, Origin: WEB },
        })
      ).status,
    ).toBe(401);
    const refused = await add(app, oldA, true);
    expect(refused.state).toMatch(/^add\.setup\./);
    expect((await finishSetup(app, oldA, "bravo", refused)).headers.get("location")).toBe(
      `${WEB}/?addCharacter=failed`,
    );
    expect((await finishSetup(app, oldA, "alpha", refused)).headers.get("location")).toBe(
      `${WEB}/?addCharacter=failed`,
    );
    expect(await me(oldA)).toMatchObject({
      session: { characterId: 101 },
      accountSetupAvailable: true,
    });
    expect(db.prepare("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 0 });
    expect(legacySettings(db)).toEqual(originals);

    const alpha = cookie(
      await finishSetup(app, oldA, "alpha", await add(app, oldA, true)),
      "yomawari_session",
    );
    expect(alpha).not.toBe(oldA);
    expect(
      (
        await app.request(`${AUTH_ROSTER_PATH}?setup=1`, {
          method: "POST",
          headers: { Cookie: alpha, Origin: WEB },
        })
      ).status,
    ).toBe(401);
    expect(await me(oldA)).toMatchObject({ session: null });
    expect(await me(alpha)).toMatchObject({
      session: { characterId: 101 },
      rosterAvailable: true,
      eventStream: null,
    });
    expect(await me(alpha)).not.toHaveProperty("accountSetupAvailable");
    expect(await me(alpha)).not.toHaveProperty("selectionGeneration");
    expect((await select(app, alpha, 102, 0)).status).toBe(404);
    await linkCharacter(app, alpha);
    expect(await me(alpha)).toMatchObject({ session: { characterId: 101 } });
    expect(
      await (await app.request(AUTH_ROSTER_PATH, { headers: { Cookie: alpha } })).json(),
    ).toEqual({
      activeCharacterId: 101,
      characters: [
        { characterId: 101, characterName: "alpha" },
        { characterId: 102, characterName: "bravo" },
      ],
    });

    const bravo = await login(app, "bravo");
    expect(bravo).not.toBe(alpha);
    expect(await me(bravo)).toMatchObject({ session: { characterId: 102 }, rosterAvailable: true });
    expect(await (await settingsGet(app, bravo, 102)).json()).toEqual(alphaLegacy);
    expect((await settingsGet(app, alpha, 102)).status).toBe(403);
    expect((await settingsPut(app, bravo, 102, changedDto)).status).toBe(200);
    expect(await (await settingsGet(app, alpha, 101)).json()).toEqual(changedDto);
    expect(await (await settingsGet(app, oldB, 102)).json()).toEqual(bravoLegacy);
    expect(legacySettings(db)).toEqual(originals);

    expect((await location(app, oldB, 102)).status).toBe(503);
    expect((await location(app, bravo, 101)).status).toBe(403);
    expect(await (await location(app, alpha, 101)).json()).toEqual({ systemId: 30_000_101 });
    expect(await (await location(app, bravo, 102)).json()).toEqual({ systemId: 30_000_102 });
    for (const [browser, id] of [
      [alpha, 101],
      [bravo, 102],
    ] as const) {
      const sync = await app.request(jumpBridgesSyncPath(toCharacterId(id)), {
        method: "POST",
        headers: { Cookie: browser, Origin: WEB },
      });
      expect(sync.status).toBe(200);
    }
    expect(refresh.mock.calls).toEqual([["fake-refresh-101"], ["fake-refresh-102"]]);
    expect(findAnsiblex.mock.calls).toEqual([
      [101, "fake-access-101"],
      [102, "fake-access-102"],
    ]);
    expect(db.prepare("SELECT count(*) AS n FROM account_character_grants").get()).toEqual({
      n: 2,
    });
    expect(db.prepare("SELECT count(*) AS n FROM sessions").get()).toEqual({ n: 1 });

    for (const browser of [oldB, bravo]) {
      expect(
        (
          await app.request(AUTH_LOGOUT_PATH, {
            method: "DELETE",
            headers: { Cookie: browser, Origin: WEB },
          })
        ).status,
      ).toBe(204);
      expect(await me(browser)).toMatchObject({ session: null });
    }
    expect(revoke).not.toHaveBeenCalled();
    expect(await me(alpha)).toMatchObject({ session: { characterId: 101 } });
    expect(db.prepare("SELECT count(*) AS n FROM account_character_grants").get()).toEqual({
      n: 2,
    });
    const reopened = setup("ordinary", dbPath).app;
    expect(await me(alpha, reopened)).toMatchObject({
      session: { characterId: 101 },
      rosterAvailable: true,
    });
    expect(await (await settingsGet(reopened, alpha, 101)).json()).toEqual(changedDto);
  });

  it("discards in-flight Location and contacts for a logged-out bound browser", async () => {
    const { app, fetchSystemId, fetchContacts, contactLists } = setup("ordinary");
    const original = await login(app, "alpha");
    const alpha = cookie(
      await finishSetup(app, original, "alpha", await add(app, original, true)),
      "yomawari_session",
    );
    await linkCharacter(app, alpha);
    const bravo = await login(app, "bravo");

    const locationStarted = deferred<undefined>();
    const locationResult = deferred<Awaited<ReturnType<LocationSource["fetchSystemId"]>>>();
    fetchSystemId.mockImplementationOnce(() => {
      locationStarted.resolve(undefined);
      return locationResult.promise;
    });
    const contactsStarted = deferred<undefined>();
    const contactsResult = deferred<Awaited<ReturnType<ContactsSource["fetchContacts"]>>>();
    fetchContacts.mockImplementationOnce(() => {
      contactsStarted.resolve(undefined);
      return contactsResult.promise;
    });
    const contacts = (browser: string, id: number) =>
      app.request(`/api/v1/characters/${String(id)}/contact-lists`, {
        headers: { Cookie: browser },
      });
    const pendingLocation = location(app, alpha, 101);
    const pendingContacts = contacts(alpha, 101);
    await Promise.all([locationStarted.promise, contactsStarted.promise]);
    expect((await browserLogout(app, alpha)).status).toBe(204);

    locationResult.resolve(toSystemId(30_000_101));
    contactsResult.resolve(contactLists);
    for (const response of await Promise.all([pendingLocation, pendingContacts])) {
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(await response.json()).toEqual({
        error: { code: "unauthorized", message: "Login required" },
      });
    }
    expect(await (await location(app, bravo, 102)).json()).toEqual({ systemId: 30_000_102 });
    expect(await (await contacts(bravo, 102)).json()).toEqual({ contactLists });
  });

  it.each([true, false])(
    "drops pending legacy Location after enrollment (same browser=%s) without clearing a new cookie",
    async (sameBrowser) => {
      const { app, fetchSystemId } = setup("ordinary");
      const legacy = await login(app, "alpha");
      const enrollment = sameBrowser ? legacy : await login(app, "alpha");
      const started = deferred<undefined>();
      const result = deferred<Awaited<ReturnType<LocationSource["fetchSystemId"]>>>();
      fetchSystemId.mockImplementationOnce(() => {
        started.resolve(undefined);
        return result.promise;
      });
      const pending = location(app, legacy, 101);
      await started.promise;

      const alpha = cookie(
        await finishSetup(app, enrollment, "alpha", await add(app, enrollment, true)),
        "yomawari_session",
      );
      result.resolve(toSystemId(30_000_101));
      const stale = await pending;
      expect(stale.status).toBe(401);
      expect(stale.headers.getSetCookie()).toEqual([]);
      expect(await stale.json()).not.toHaveProperty("systemId");
      expect(await (await location(app, alpha, 101)).json()).toEqual({ systemId: 30_000_101 });
    },
  );

  it.each([true, false])(
    "keeps saved Ansiblex when another browser enrolls during legacy sync (empty=%s)",
    async (empty) => {
      const { app, findAnsiblex } = setup("ordinary");
      const legacy = await login(app, "alpha");
      const enroll = await login(app, "alpha");
      expect(await (await bridgeSync(app, legacy, 101)).json()).toEqual(savedWest);

      const started = deferred<undefined>();
      const result = deferred<Awaited<ReturnType<AnsiblexSource["find"]>>>();
      findAnsiblex.mockImplementationOnce(() => {
        started.resolve(undefined);
        return result.promise;
      });
      const pending = bridgeSync(app, legacy, 101);
      await started.promise;
      const alpha = cookie(
        await finishSetup(app, enroll, "alpha", await add(app, enroll, true)),
        "yomawari_session",
      );
      result.resolve(empty ? [] : [changedStructure]);
      const stale = await pending;
      expect(stale.status).toBe(401);
      expect(stale.headers.getSetCookie()).toEqual([]);
      expect(await stale.json()).not.toHaveProperty("bridges");
      expect(await (await bridgeList(app, alpha, 101)).json()).toEqual(savedWest);
    },
  );

  it("ignores a valid CCP response if the initiating browser logged out while it was pending", async () => {
    const { app, db, exchangeCode, revoke } = setup("ordinary");
    const other = await login(app, "other");
    const old = await login(app, "alpha");
    const attempt = await add(app, old, true);
    const started = deferred<undefined>();
    const result = deferred<Awaited<ReturnType<EveSso["exchangeCode"]>>>();
    exchangeCode.mockImplementationOnce(() => {
      started.resolve(undefined);
      return result.promise;
    });
    const callback = finishSetup(app, old, "alpha", attempt);
    await started.promise;
    expect(
      (
        await app.request(AUTH_LOGOUT_PATH, {
          method: "DELETE",
          headers: { Cookie: old, Origin: WEB },
        })
      ).status,
    ).toBe(204);
    expect(revoke).not.toHaveBeenCalled();
    result.resolve({
      characterId: toCharacterId(101),
      characterName: "alpha",
      characterOwnerHash: "fake-owner-101",
      scopes: [ESI_SCOPE_READ_LOCATION],
      refreshToken: "fresh-fake-refresh",
    });
    const refused = await callback;
    expect(refused.headers.get("location")).toBe(`${WEB}/?addCharacter=failed`);
    expect(
      refused.headers.getSetCookie().some((value) => value.startsWith("yomawari_session=")),
    ).toBe(false);
    expect(db.prepare("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT count(*) AS n FROM account_character_grants").get()).toEqual({
      n: 0,
    });
    expect(
      await (await app.request(AUTH_ME_PATH, { headers: { Cookie: other } })).json(),
    ).toMatchObject({ session: { characterId: 201 } });
  });

  it("rolls back legacy-session retirement when the same-character enrollment cannot save Settings", async () => {
    const { app, db, revoke } = setup("ordinary");
    const old = await login(app, "alpha");
    expect((await settingsPut(app, old, 101, alphaLegacy)).status).toBe(200);
    db.exec(`CREATE TRIGGER reject_shared_settings BEFORE INSERT ON settings
      WHEN NEW.id LIKE 'account:%' BEGIN SELECT RAISE(ABORT, 'fixture settings rejection'); END;`);
    const response = await finishSetup(app, old, "alpha", await add(app, old, true));
    expect(response.headers.get("location")).toBe(`${WEB}/?addCharacter=failed`);
    expect(
      response.headers.getSetCookie().some((value) => value.startsWith("yomawari_session=")),
    ).toBe(false);
    expect(await (await settingsGet(app, old, 101)).json()).toEqual(alphaLegacy);
    expect(db.prepare("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT count(*) AS n FROM account_character_grants").get()).toEqual({
      n: 0,
    });
    expect(revoke).not.toHaveBeenCalled();
  });
});

describe("explicit account Settings fixture HTTP", () => {
  it("seeds from the first verified character, even when the roster later sorts another first", async () => {
    const { app, db, legacy, withoutSettings } = setup("switch-settings");
    const store = new SqliteSettingsRepository(db);
    await store.put(
      createSettings({ ...alphaLegacy, ownerId: ownerIdForCharacter(toCharacterId(101)) }),
    );
    await store.put(
      createSettings({ ...bravoLegacy, ownerId: ownerIdForCharacter(toCharacterId(102)) }),
    );
    const originalLegacy = legacySettings(db);
    const bravo = await login(app, "bravo");
    const me: unknown = await (
      await app.request(AUTH_ME_PATH, { headers: { Cookie: bravo } })
    ).json();
    expect(me).toHaveProperty("sharedSettingsAvailable", true);
    expect(me).not.toHaveProperty("characterAnsiblexAvailable");
    expect(await (await settingsGet(app, bravo, 102)).json()).toEqual(bravoLegacy);
    await linkCharacter(app, bravo, "alpha");
    const roster = await app.request(AUTH_ROSTER_PATH, { headers: { Cookie: bravo } });
    expect(await roster.json()).toMatchObject({
      characters: [{ characterId: 101 }, { characterId: 102 }],
    });

    expect((await settingsGet(app, bravo, 101)).status).toBe(403);
    expect((await select(app, bravo, 101, 0)).status).toBe(204);
    expect(await (await settingsGet(app, bravo, 101)).json()).toEqual(bravoLegacy);
    const saved = await settingsPut(app, bravo, 101, changedDto);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(await saved.json()).toEqual(changedDto);
    expect((await select(app, bravo, 102, 1)).status).toBe(204);
    expect(await (await settingsGet(app, bravo, 102)).json()).toEqual(changedDto);
    const alphaAfterRelogin = await login(app, "alpha", bravo);
    expect((await settingsGet(app, bravo, 102)).status).toBe(401);
    expect(await (await settingsGet(app, alphaAfterRelogin, 101)).json()).toEqual(changedDto);
    expect(legacySettings(db)).toEqual(originalLegacy);
    expect(
      db.prepare("SELECT count(*) AS count FROM settings WHERE id LIKE 'account:%'").get(),
    ).toMatchObject({ count: 1 });

    const oldAlpha = await login(legacy, "alpha");
    expect(await (await settingsGet(legacy, oldAlpha, 101)).json()).toEqual(alphaLegacy);
    expect((await settingsGet(withoutSettings, alphaAfterRelogin, 101)).status).toBe(404);
  });

  it("inserts defaults once and refuses cross-account, unauthenticated and unsafe writes", async () => {
    const { app, db, legacy } = setup("switch-settings");
    const alpha = await login(app, "alpha");
    const other = await login(app, "other");
    expect(await (await settingsGet(app, alpha, 101)).json()).toEqual(defaultDto);
    expect(await (await settingsGet(app, other, 201)).json()).toEqual(defaultDto);
    const owner = db
      .prepare("SELECT account_id FROM account_character_claims WHERE character_id = 101")
      .get();
    if (typeof owner?.account_id !== "string") throw new Error("Missing fake account owner");
    const forgedOwner = toOwnerId(`account:${owner.account_id}`);

    expect((await settingsGet(app, "", 201)).status).toBe(401);
    expect((await settingsGet(app, other, 101)).status).toBe(403);
    expect((await settingsPut(app, other, 101, changedDto)).status).toBe(403);
    const oldOther = await login(legacy, "other");
    expect((await settingsGet(app, oldOther, 201)).status).toBe(401);
    expect((await settingsPut(app, other, 201, changedDto, null)).status).toBe(403);
    expect(
      (await settingsPut(app, other, 201, changedDto, "https://untrusted.example.test")).status,
    ).toBe(403);
    expect((await settingsPut(app, other, 201, { ...changedDto, watchRange: 99 })).status).toBe(
      400,
    );
    expect(await (await settingsGet(app, other, 201)).json()).toEqual(defaultDto);
    const saved = await settingsPut(app, other, 201, {
      ...changedDto,
      ownerId: forgedOwner,
      characterId: 101,
    });
    expect(await saved.json()).toEqual(changedDto);
    expect(await (await settingsGet(app, alpha, 101)).json()).toEqual(defaultDto);
    expect(await (await settingsGet(app, other, 201)).json()).toEqual(changedDto);
    expect(legacySettings(db)).toEqual([]);
  });

  it("fails closed for a previously bound account without settings and does not guess on relogin", async () => {
    const { app, withoutSettings, db } = setup("switch-settings");
    const earlier = await login(withoutSettings, "bravo");
    await linkCharacter(withoutSettings, earlier, "alpha");
    const store = new SqliteSettingsRepository(db);
    await store.put(
      createSettings({ ...alphaLegacy, ownerId: ownerIdForCharacter(toCharacterId(101)) }),
    );
    const originalLegacy = legacySettings(db);

    const before = await settingsGet(app, earlier, 102);
    expect(before.status).toBe(503);
    expect(await before.json()).toEqual({
      error: { code: "unavailable", message: "Account settings have not been initialized" },
    });
    const alpha = await login(app, "alpha", earlier);
    expect((await settingsGet(app, alpha, 101)).status).toBe(503);
    expect((await settingsPut(app, alpha, 101, changedDto)).status).toBe(503);
    expect(
      db.prepare("SELECT count(*) AS count FROM settings WHERE id LIKE 'account:%'").get(),
    ).toMatchObject({ count: 0 });
    expect(legacySettings(db)).toEqual(originalLegacy);
  });

  it("rolls back new ownership, grant and binding if account Settings cannot be initialized", async () => {
    const { app, db } = setup("switch-settings");
    db.exec(`CREATE TRIGGER refuse_seed BEFORE INSERT ON settings WHEN NEW.id LIKE 'account:%'
      BEGIN SELECT RAISE(ABORT, 'synthetic settings seed failure'); END`);
    const start = await app.request(AUTH_LOGIN_PATH);
    const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const failed = await app.request(`${AUTH_CALLBACK_PATH}?state=${state}&code=alpha`, {
      headers: { Cookie: cookie(start, "yomawari_login") },
    });
    expect(failed.headers.get("location")).toBe(`${WEB}/?login=failed`);
    expect(
      failed.headers.getSetCookie().some((value) => value.startsWith("yomawari_session=")),
    ).toBe(false);
    expect(
      db
        .prepare(
          `SELECT
      (SELECT count(*) FROM accounts) AS owners,
      (SELECT count(*) FROM account_character_claims) AS claims,
      (SELECT count(*) FROM account_character_grants) AS grants,
      (SELECT count(*) FROM account_sessions) AS bindings,
      (SELECT count(*) FROM settings) AS settings`,
        )
        .get(),
    ).toMatchObject({ owners: 0, claims: 0, grants: 0, bindings: 0, settings: 0 });
  });
});

function bridgeList(app: App, browser: string, characterId: number) {
  return app.request(jumpBridgesPath(characterId), { headers: { Cookie: browser } });
}

function bridgeSync(app: App, browser: string, characterId: number, origin: string | null = WEB) {
  return app.request(jumpBridgesSyncPath(characterId), {
    method: "POST",
    headers: { Cookie: browser, ...(origin === null ? {} : { Origin: origin }) },
  });
}

function bridgeDocument(db: DatabaseSync, characterId: number): Record<string, unknown> | null {
  const row = db
    .prepare("SELECT body FROM jump_bridge_sets WHERE id = ?")
    .get(`character:${String(characterId)}`);
  return typeof row?.body === "string" ? (JSON.parse(row.body) as Record<string, unknown>) : null;
}

const savedWest = { bridges: [{ from: WEST, to: RELAY, kind: "jumpBridge" }] };
const savedEast = { bridges: [{ from: EAST, to: RELAY, kind: "jumpBridge" }] };
const staleSelection = {
  error: { code: "selectionChanged", message: "Character selection changed" },
};

describe("explicit multi-character Ansiblex fixture HTTP", () => {
  it("uses the selected canonical grant and keeps one set per character in the same account", async () => {
    const { app, withoutSettings, db, findAnsiblex } = setup("switch-ansiblex");
    const alpha = await login(app, "alpha");
    const me: unknown = await (
      await app.request(AUTH_ME_PATH, { headers: { Cookie: alpha } })
    ).json();
    const disabled: unknown = await (
      await withoutSettings.request(AUTH_ME_PATH, { headers: { Cookie: alpha } })
    ).json();
    expect(me).toHaveProperty("characterAnsiblexAvailable", true);
    expect(me).not.toHaveProperty("sharedSettingsAvailable");
    expect(disabled).not.toHaveProperty("characterAnsiblexAvailable");
    expect(disabled).not.toHaveProperty("sharedSettingsAvailable");
    expect((await bridgeList(withoutSettings, alpha, 101)).status).toBe(404);
    await linkCharacter(app, alpha);
    expect(await (await bridgeList(app, alpha, 101)).json()).toEqual({ bridges: [] });
    const a = await bridgeSync(app, alpha, 101);
    expect(a.headers.get("cache-control")).toBe("no-store");
    expect(await a.json()).toEqual(savedWest);
    const verifiedA = bridgeDocument(db, 101);
    expect(typeof verifiedA?.lastVerifiedSyncAtMs).toBe("number");
    expect((await select(app, alpha, 102, 0)).status).toBe(204);
    expect((await bridgeList(app, alpha, 101)).status).toBe(403);
    expect(await (await bridgeList(app, alpha, 102)).json()).toEqual({ bridges: [] });
    expect(await (await bridgeSync(app, alpha, 102)).json()).toEqual(savedEast);
    const verifiedB = bridgeDocument(db, 102);
    expect(typeof verifiedB?.lastVerifiedSyncAtMs).toBe("number");
    expect(bridgeDocument(db, 101)).toEqual(verifiedA);
    expect(await (await bridgeList(app, alpha, 102)).json()).toEqual(savedEast);
    expect((await select(app, alpha, 101, 1)).status).toBe(204);
    expect(await (await bridgeList(app, alpha, 101)).json()).toEqual(savedWest);
    expect(findAnsiblex.mock.calls).toEqual([
      [101, "fake-access-101"],
      [102, "fake-access-102"],
    ]);
    expect(db.prepare("SELECT id FROM jump_bridge_sets ORDER BY id").all()).toEqual([
      { id: "character:101" },
      { id: "character:102" },
    ]);
    findAnsiblex.mockResolvedValueOnce([]);
    const zeroAt = Date.now() + 1_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(zeroAt);
    const empty = await Promise.resolve(bridgeSync(app, alpha, 101)).finally(() => {
      clock.mockRestore();
    });
    expect(empty.status).toBe(200);
    expect(empty.headers.get("cache-control")).toBe("no-store");
    expect(await empty.json()).toEqual({ bridges: [] });
    expect(await (await bridgeList(app, alpha, 101)).json()).toEqual({ bridges: [] });
    expect(bridgeDocument(db, 101)).toEqual({
      bridges: [],
      lastVerifiedSyncAtMs: zeroAt,
    });
    expect(bridgeDocument(db, 102)).toEqual(verifiedB);
    expect((await select(app, alpha, 102, 2)).status).toBe(204);
    expect(await (await bridgeList(app, alpha, 102)).json()).toEqual(savedEast);
  });

  it("refuses other accounts, wrong/invalid character, missing scopes, unsafe origins and manual writes", async () => {
    const { app, db, findAnsiblex, refresh } = setup("switch-ansiblex");
    const alpha = await login(app, "alpha");
    const other = await login(app, "other");
    expect((await bridgeList(app, "", 101)).status).toBe(401);
    expect((await bridgeList(app, other, 101)).status).toBe(403);
    expect((await bridgeSync(app, other, 101)).status).toBe(403);
    expect((await bridgeSync(app, alpha, 102)).status).toBe(403);
    expect((await bridgeSync(app, alpha, 0)).status).toBe(400);
    expect((await bridgeSync(app, alpha, 101, null)).status).toBe(403);
    expect((await bridgeSync(app, alpha, 101, "https://other.example.test")).status).toBe(403);
    const manual = await app.request(jumpBridgesPath(101), {
      method: "PUT",
      headers: { Cookie: alpha, Origin: WEB },
      body: JSON.stringify({ bridges: [{ from: WEST, to: RELAY }] }),
    });
    expect(manual.status).toBe(404);
    expect(refresh).not.toHaveBeenCalled();
    const denied = await bridgeSync(app, other, 201);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: { code: "forbidden", reason: "scopeMissing" },
    });
    expect(findAnsiblex).not.toHaveBeenCalled();
    expect(db.prepare("SELECT count(*) AS total FROM jump_bridge_sets").get()).toEqual({
      total: 0,
    });
  });

  it.each([
    { aba: false, empty: false },
    { aba: true, empty: false },
    { aba: true, empty: true },
  ])(
    "does not save a held A sync after selection changes (ABA: $aba, zero: $empty)",
    async ({ aba, empty }) => {
      const { app, db, findAnsiblex } = setup("switch-ansiblex");
      const alpha = await login(app, "alpha");
      await linkCharacter(app, alpha);
      expect(await (await bridgeSync(app, alpha, 101)).json()).toEqual(savedWest);
      const verified = bridgeDocument(db, 101);

      const waiting = deferred<undefined>();
      const release = deferred<Awaited<ReturnType<AnsiblexSource["find"]>>>();
      findAnsiblex.mockImplementationOnce(() => {
        waiting.resolve(undefined);
        return release.promise;
      });
      const held = bridgeSync(app, alpha, 101);
      await waiting.promise;
      expect((await select(app, alpha, 102, 0)).status).toBe(204);
      expect(await (await bridgeSync(app, alpha, 102)).json()).toEqual(savedEast);
      if (aba) expect((await select(app, alpha, 101, 1)).status).toBe(204);
      release.resolve(empty ? [] : [changedStructure]);

      const response = await held;
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual(staleSelection);
      expect(bridgeDocument(db, 101)).toEqual(verified);
      if (!aba) expect((await select(app, alpha, 101, 1)).status).toBe(204);
      expect(await (await bridgeList(app, alpha, 101)).json()).toEqual(savedWest);
      expect((await select(app, alpha, 102, 2)).status).toBe(204);
      expect(await (await bridgeList(app, alpha, 102)).json()).toEqual(savedEast);
    },
  );

  it("keeps saved sets on upstream failure or unverifiable mixed results", async () => {
    const { app, db, findAnsiblex } = setup("switch-ansiblex");
    const alpha = await login(app, "alpha");
    expect(await (await bridgeSync(app, alpha, 101)).json()).toEqual(savedWest);
    const verified = bridgeDocument(db, 101);
    findAnsiblex
      .mockRejectedValueOnce(new Error("sensitive fake upstream detail"))
      .mockResolvedValueOnce([changedStructure, { systemId: WEST, name: "Invalid gate name" }]);
    for (let index = 0; index < 2; index += 1) {
      const response = await bridgeSync(app, alpha, 101);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: { code: "unavailable", message: "Ansiblex sync could not verify the results" },
      });
      expect(await (await bridgeList(app, alpha, 101)).json()).toEqual(savedWest);
      expect(bridgeDocument(db, 101)).toEqual(verified);
    }
    expect(findAnsiblex).toHaveBeenCalledTimes(3);
  });
});

function browserLogout(app: App, browser: string) {
  return app.request(AUTH_LOGOUT_PATH, {
    method: "DELETE",
    headers: { Cookie: browser, Origin: WEB },
  });
}

it("serves an empty history only for authenticated requests to known systems before the first write", async () => {
  const { app } = setup("ordinary");
  const path = "/killmails/v1/systems/" + String(WEST) + "/history.json";
  expect((await app.request(path)).status).toBe(401);
  const headers = { Cookie: await login(app, "alpha") };
  const response = await app.request(path, { headers });
  expect(response.status).toBe(200);
  expect(JSON.parse(gunzipSync(Buffer.from(await response.arrayBuffer())).toString())).toEqual({
    v: 1,
    systemId: WEST,
    updatedAt: expect.any(String) as unknown,
    names: {},
    tickers: {},
    killmails: [],
  });
  const etag = response.headers.get("ETag");
  expect(
    (await app.request(path, { headers: { ...headers, "If-None-Match": etag ?? "" } })).status,
  ).toBe(304);
  expect((await app.request("/killmails/v1/systems/999/history.json", { headers })).status).toBe(
    404,
  );
  expect((await app.request("/killmails/v1/latest.json", { headers })).status).toBe(404);
});

describe("ordinary single-browser logout", () => {
  it("ends only the requesting preview browser, invalidates its Add, and drops its delayed private results", async () => {
    const { app, db, revoke, exchangeCode, fetchSystemId, findAnsiblex } = setup("switch-full");
    const browserA = await login(app, "alpha");
    await linkCharacter(app, browserA);
    const browserB = await login(app, "bravo");
    expect(browserB).not.toBe(browserA);
    expect(
      db.prepare("SELECT count(DISTINCT account_id) AS accounts FROM account_sessions").get(),
    ).toEqual({ accounts: 1 });
    const me = (browser: string) => app.request(AUTH_ME_PATH, { headers: { Cookie: browser } });
    const beforeB: unknown = await (await me(browserB)).json();
    expect(beforeB).toMatchObject({ session: { characterId: 102 }, selectionGeneration: 0 });
    expect(await (await me(browserA)).json()).toMatchObject({ session: { characterId: 101 } });

    expect(await (await settingsPut(app, browserA, 101, changedDto)).json()).toEqual(changedDto);
    expect(await (await bridgeSync(app, browserA, 101)).json()).toEqual(savedWest);
    expect(await (await bridgeSync(app, browserB, 102)).json()).toEqual(savedEast);
    const pendingA = await add(app, browserA);
    const pendingB = await add(app, browserB);
    const intents = () =>
      db.prepare("SELECT state FROM account_add_character_intents ORDER BY state").all();
    expect(intents()).toEqual([{ state: pendingA.state }, { state: pendingB.state }]);

    const locationStarted = deferred<undefined>();
    const locationResult = deferred<Awaited<ReturnType<LocationSource["fetchSystemId"]>>>();
    fetchSystemId.mockImplementationOnce(() => {
      locationStarted.resolve(undefined);
      return locationResult.promise;
    });
    const bridgeStarted = deferred<undefined>();
    const bridgeResult = deferred<Awaited<ReturnType<AnsiblexSource["find"]>>>();
    findAnsiblex.mockImplementationOnce(() => {
      bridgeStarted.resolve(undefined);
      return bridgeResult.promise;
    });
    const oldLocation = location(app, browserA, 101);
    const oldSync = bridgeSync(app, browserA, 101);
    // Snapshots compare settings, structures and grant metadata without reading refresh credentials.
    const persisted = () => ({
      grants: db
        .prepare(
          `SELECT character_id, revision, protected_refresh_token IS NOT NULL AS present
        FROM account_character_grants ORDER BY character_id`,
        )
        .all(),
      shared: db.prepare("SELECT id, body FROM settings ORDER BY id").all(),
      bridges: db.prepare("SELECT id, body FROM jump_bridge_sets ORDER BY id").all(),
    });
    try {
      await Promise.all([locationStarted.promise, bridgeStarted.promise]);
      const before = persisted();
      expect(before.grants).toMatchObject([
        { character_id: 101, present: 1 },
        { character_id: 102, present: 1 },
      ]);
      const loggedOut = await browserLogout(app, browserA);
      expect(loggedOut.status).toBe(204);
      expect(loggedOut.headers.get("cache-control")).toBe("no-store");
      expect(loggedOut.headers.getSetCookie()).toEqual([
        expect.stringMatching(/^yomawari_session=;.*Max-Age=0/i),
      ]);
      expect(persisted()).toEqual(before);
      expect(intents()).toEqual([{ state: pendingB.state }]);
      expect(db.prepare("SELECT count(*) AS sessions FROM account_sessions").get()).toEqual({
        sessions: 1,
      });
      expect(
        db.prepare("SELECT count(*) AS selections FROM account_session_selections").get(),
      ).toEqual({ selections: 1 });

      locationResult.resolve(toSystemId(30_000_101));
      bridgeResult.resolve([changedStructure]);
      for (const response of await Promise.all([oldLocation, oldSync])) {
        expect(response.status).toBe(409);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.json()).toEqual(staleSelection);
      }
      expect(persisted()).toEqual(before);
    } finally {
      locationResult.resolve(toSystemId(30_000_101));
      bridgeResult.resolve([changedStructure]);
    }

    expect(await (await me(browserA)).json()).toEqual({ loginAvailable: true, session: null });
    for (const response of await Promise.all([
      location(app, browserA, 101),
      settingsGet(app, browserA, 101),
      bridgeList(app, browserA, 101),
      app.request(AUTH_ROSTER_PATH, { headers: { Cookie: browserA } }),
    ]))
      expect(response.status).toBe(401);

    const addUrl = `${AUTH_CALLBACK_PATH}?state=${pendingA.state}&code=other`;
    const exchanges = exchangeCode.mock.calls.length;
    for (const browser of [browserA, browserB]) {
      const rejected = await app.request(addUrl, {
        headers: { Cookie: `${browser}; ${pendingA.marker}` },
      });
      expect(rejected.headers.get("location")).toBe(`${WEB}/?addCharacter=failed`);
    }
    expect(exchangeCode).toHaveBeenCalledTimes(exchanges);
    expect(intents()).toEqual([{ state: pendingB.state }]);
    const ownCallback = await app.request(
      `${AUTH_CALLBACK_PATH}?state=${pendingB.state}&code=alpha`,
      {
        headers: { Cookie: `${browserB}; ${pendingB.marker}` },
      },
    );
    expect(ownCallback.headers.get("location")).toBe(`${WEB}/`);
    expect(intents()).toEqual([]);

    expect(await (await me(browserB)).json()).toEqual(beforeB);
    expect(await (await settingsGet(app, browserB, 102)).json()).toEqual(changedDto);
    expect(await (await bridgeList(app, browserB, 102)).json()).toEqual(savedEast);
    expect(await (await location(app, browserB, 102)).json()).toEqual({ systemId: 30_000_102 });
    expect((await select(app, browserB, 101, 0)).status).toBe(204);
    expect(await (await location(app, browserB, 101)).json()).toEqual({ systemId: 30_000_101 });
    expect(await (await bridgeList(app, browserB, 101)).json()).toEqual(savedWest);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("keeps legacy local logout behavior under its existing single-character session", async () => {
    const { app, revoke } = setup(false);
    const session = await login(app, "alpha");
    expect((await browserLogout(app, session)).status).toBe(204);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("fake-refresh-101");
    const after = await app.request(AUTH_ME_PATH, { headers: { Cookie: session } });
    expect(await after.json()).toMatchObject({ session: null });
  });
});
