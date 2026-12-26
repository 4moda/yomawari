import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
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
    exchangeCode: () =>
      Promise.resolve({
        characterId: toCharacterId(101),
        characterName: "alpha",
        scopes: [],
        refreshToken: "fake-refresh-101",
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
  const callback = await app.request(`${AUTH_CALLBACK_PATH}?code=alpha&state=state1`, {
    headers: { Cookie: cookie(start, "yomawari_login") },
  });
  expect(callback.status).toBe(302);
  return cookie(callback, "yomawari_session");
}

describe("normal local app", () => {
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
