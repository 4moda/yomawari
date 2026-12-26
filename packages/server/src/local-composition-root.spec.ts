import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_ADD_QUERY,
  AUTH_CALLBACK_PATH,
  AUTH_LINKED_CHARACTER_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
} from "@yomawari/shared/auth";
import { JUMP_BRIDGES_PATH } from "@yomawari/shared/jump-bridges";
import { SETTINGS_PATH } from "@yomawari/shared/settings";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { EveSso } from "./application/identity/eve-sso.port";
import { createApiContainer } from "./composition-root";
import { registerSqliteStorage } from "./composition/sqlite.registry";
import { loadStarMap } from "./infrastructure/cartography/star-map.loader";
import { createLocalApp, openLocalFeed } from "./local-composition-root";

const WEB = "http://127.0.0.1:4173";
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0).reverse()) close();
});

function setup() {
  const db = new DatabaseSync(":memory:");
  cleanups.push(() => {
    db.close();
  });
  const revoke = vi.fn<EveSso["revoke"]>().mockResolvedValue(undefined);
  const sso: EveSso = {
    startLogin: () => ({
      url: "https://sso.example.test/?state=state1",
      state: "state1",
      codeVerifier: "fake-verifier",
    }),
    // The code is the character ID.
    exchangeCode: (code) =>
      Promise.resolve({
        characterId: toCharacterId(Number(code)),
        characterName: `Pilot ${code}`,
        scopes: [],
        refreshToken: `fake-refresh-${code}`,
      }),
    refresh: () => Promise.reject(new Error("Not used")),
    revoke,
  };
  const options = {
    registerStorage: (container: Parameters<typeof registerSqliteStorage>[0]) => {
      registerSqliteStorage(container, db);
    },
    sso,
    webUrl: WEB,
    secureCookies: false,
  };
  const starMap = loadStarMap({
    formatVersion: 2,
    sde: { buildNumber: 1, releaseDate: "2026-01-01T00:00:00Z" },
    universeMapBox: { width: 1, height: 1 },
    regions: [],
    constellations: [],
    systems: [],
    stargates: [],
  });
  const container = createApiContainer({ load: () => Promise.resolve(starMap.graph) }, options);
  const feed = openLocalFeed(container, null);
  cleanups.push(() => {
    feed.state.close();
  });
  const local = createLocalApp(container, options);
  cleanups.push(() => {
    local.close();
  });
  return { app: local.app, revoke };
}

function cookie(response: Response, name: string): string {
  const line = response.headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`));
  if (!line) throw new Error("Missing expected test cookie");
  return line.split(";")[0] ?? "";
}

type App = ReturnType<typeof setup>["app"];

async function login(app: App): Promise<string> {
  const start = await app.request(AUTH_LOGIN_PATH);
  const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=101&state=state1`, {
    headers: { Cookie: cookie(start, "yomawari_login") },
  });
  expect(callback.status).toBe(302);
  return cookie(callback, "yomawari_session");
}

/** Adds a character to the browser with the session cookie, as the menu's link does. */
async function add(app: App, session: string, characterId: number): Promise<Response> {
  const start = await app.request(
    `${AUTH_LOGIN_PATH}?${AUTH_ADD_QUERY.name}=${AUTH_ADD_QUERY.value}`,
  );
  return app.request(`${AUTH_CALLBACK_PATH}?code=${String(characterId)}&state=state1`, {
    headers: { Cookie: `${cookie(start, "yomawari_login")}; ${session}` },
  });
}

const pathOf = (template: string, characterId: number) =>
  template.replace(":characterId", String(characterId));

describe("normal local app", () => {
  it("adds a character, acts as it, and takes it out again", async () => {
    const { app, revoke } = setup();
    const session = await login(app);
    const headers = { Cookie: session, Origin: WEB };
    const status = async (path: string, characterId: number) =>
      (await app.request(pathOf(path, characterId), { headers })).status;
    expect(await status(JUMP_BRIDGES_PATH, 102)).toBe(403);

    const added = await add(app, session, 102);
    expect(added.headers.get("location")).toBe(`${WEB}/`);
    // The browser keeps the session it has.
    expect(added.headers.getSetCookie().join()).not.toContain("yomawari_session=");
    const me = await app.request(AUTH_ME_PATH, { headers });
    expect(await me.json()).toMatchObject({
      session: { characterId: 101 },
      linkedCharacters: [
        { characterId: 102, characterName: "Pilot 102", scopes: [], loginRequired: false },
      ],
    });
    expect(await status(JUMP_BRIDGES_PATH, 101)).toBe(200);
    expect(await status(JUMP_BRIDGES_PATH, 102)).toBe(200);
    expect(await status(JUMP_BRIDGES_PATH, 103)).toBe(403);
    // The settings are the main character's, for everyone.
    expect(await status(SETTINGS_PATH, 101)).toBe(200);
    expect(await status(SETTINGS_PATH, 102)).toBe(403);

    const remove = (id: string, init: RequestInit = {}) =>
      app.request(AUTH_LINKED_CHARACTER_PATH.replace(":characterId", id), {
        method: "DELETE",
        headers,
        ...init,
      });
    const elsewhere = { Cookie: session, Origin: "https://other.example.test" };
    expect((await remove("102", { headers: elsewhere })).status).toBe(403);
    expect((await remove("102", { headers: { Origin: WEB } })).status).toBe(401);
    expect((await remove("x")).status).toBe(400);
    expect((await remove("102")).status).toBe(204);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("fake-refresh-102");
    expect(await status(JUMP_BRIDGES_PATH, 102)).toBe(403);
  });

  it("adds nothing without a session", async () => {
    const { app } = setup();
    const failed = await add(app, "none=1", 102);
    expect(failed.headers.get("location")).toBe(`${WEB}/?login=failed`);
    expect(failed.headers.getSetCookie().join()).not.toContain("yomawari_session=");
  });

  it("logs in and answers who is logged in", async () => {
    const { app } = setup();
    const session = await login(app);
    const me = await app.request(AUTH_ME_PATH, { headers: { Cookie: session } });
    expect(await me.json()).toMatchObject({ session: { characterId: 101 } });
  });

  it("ends the session and revokes its refresh token on logout", async () => {
    const { app, revoke } = setup();
    const session = await login(app);
    const loggedOut = await app.request(AUTH_LOGOUT_PATH, {
      method: "DELETE",
      headers: { Cookie: session, Origin: WEB },
    });
    expect(loggedOut.status).toBe(204);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("fake-refresh-101");
    const after = await app.request(AUTH_ME_PATH, { headers: { Cookie: session } });
    expect(await after.json()).toMatchObject({ session: null });
  });
});
