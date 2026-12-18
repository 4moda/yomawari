import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  AUTH_ROSTER_PATH,
} from "@yomawari/shared/auth";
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

function setup(enabled = true) {
  const db = new DatabaseSync(":memory:");
  cleanups.push(() => {
    db.close();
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
      scopes: ["test"],
      refreshToken: "fake-refresh-secret",
    });
  });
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
    refresh: () => Promise.reject(new Error("Unused mock refresh")),
    revoke: () => Promise.resolve(),
  };
  const options = {
    registerStorage: (container: Parameters<typeof registerSqliteStorage>[0]) => {
      registerSqliteStorage(container, db);
    },
    sso,
    webUrl: WEB,
    secureCookies: false,
    ...(enabled ? { experimentalAccountRoster: true as const } : {}),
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
  const container = createApiContainer(starMap, options);
  const feed = openLocalFeed(container, null);
  cleanups.push(() => {
    feed.state.close();
  });
  const local = createLocalApp(container, options);
  cleanups.push(() => {
    local.close();
  });
  return { app: local.app, exchangeCode };
}

type App = ReturnType<typeof setup>["app"];

function cookie(response: Response, name: string): string {
  const line = response.headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`));
  if (!line) throw new Error("Missing expected test cookie");
  return line.split(";")[0] ?? "";
}

async function login(app: App, code: string, existing?: string): Promise<string> {
  const start = await app.request(AUTH_LOGIN_PATH);
  const state = new URL(start.headers.get("location") ?? "").searchParams.get("state");
  const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=${code}&state=${state ?? ""}`, {
    headers: { Cookie: [cookie(start, "yomawari_login"), existing].filter(Boolean).join("; ") },
  });
  expect(callback.status).toBe(302);
  return cookie(callback, "yomawari_session");
}

async function add(app: App, session: string) {
  const start = await app.request(AUTH_ROSTER_PATH, {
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
