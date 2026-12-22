import { describe, expect, it, vi } from "vitest";
import { apiError } from "@yomawari/shared/api-error";
import {
  AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
  AUTH_SELECT_CHARACTER_PATH,
} from "@yomawari/shared/auth";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  JUMP_BRIDGES_PATH,
  JUMP_BRIDGES_SYNC_PATH,
  LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
} from "@yomawari/shared/jump-bridges";
import { LOCATION_PATH } from "@yomawari/shared/location";
import type { ApiRoute } from "./api.routes";
import { createHttpHandler } from "./http.handler";
import { createLocalAccountRoutes } from "./local-account.routes";

interface FakeSelection {
  readonly sessionId: string;
  readonly accountId: string;
  readonly characterId: ReturnType<typeof toCharacterId>;
  readonly generation: number;
}

const A = toCharacterId(101);
const B = toCharacterId(102);
const WEST = 30_000_011;
const WEB_ORIGIN = "http://127.0.0.1:4173";
const SESSION_NAME = "yomawari_session";

function baseSelection(overrides: Partial<FakeSelection> = {}): FakeSelection {
  return {
    sessionId: "sess-1",
    accountId: "acct-1",
    characterId: A,
    generation: 0,
    ...overrides,
  };
}

function makeDeps(
  flags: {
    readonly ansiblex?: boolean;
    readonly autoAnsiblex?: boolean;
    readonly onlineRoster?: boolean;
  } = {},
) {
  let active: FakeSelection | null = baseSelection();
  const selectCharacter = vi.fn(() =>
    Promise.resolve<"selected" | "ended" | "stale" | "forbidden">("selected"),
  );
  const refreshLocation = vi.fn(() => Promise.resolve<string | null>("tok-a"));
  const readLocation = vi.fn(() =>
    Promise.resolve<
      | { readonly status: "scopeMissing" }
      | { readonly status: "located"; readonly systemId: number }
    >({ status: "located", systemId: WEST }),
  );
  const getAnsiblex = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ bridges: [] }));
  const refreshAnsiblex = vi.fn(() => Promise.resolve<string | null>("tok-a"));
  const syncAnsiblex = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ bridges: [] }));
  const triggerAuto = vi.fn();
  const statusAuto = vi.fn(() =>
    Promise.resolve<{
      readonly kind: "ok";
      readonly body: {
        readonly characters: readonly [];
      };
    }>({ kind: "ok", body: { characters: [] } }),
  );
  const readOnlineRoster = vi.fn(
    async (_before: FakeSelection, accountStillLive: () => Promise<boolean>) => {
      if (!(await accountStillLive())) return { kind: "ended" as const };
      return {
        kind: "ok" as const,
        body: { observedAt: "2026-12-22T00:00:00.000Z", markers: [] },
      };
    },
  );
  const sessionRoutes: readonly ApiRoute[] = [
    {
      method: "GET",
      path: "/api/v1/sessions/current",
      access: "public",
      responses: [200],
      handle: () => Promise.resolve({ status: 200, body: { session: null }, noStore: true }),
    },
  ];
  const deps = {
    sessionName: SESSION_NAME,
    sessionRoutes,
    current: (secret: string | undefined) => Promise.resolve(secret === "s1" ? active : null),
    stillCurrent: (before: FakeSelection) =>
      Promise.resolve(
        active !== null &&
          active.sessionId === before.sessionId &&
          active.characterId === before.characterId &&
          active.generation === before.generation,
      ),
    isSameAccountSession: (before: FakeSelection, after: FakeSelection) =>
      before.sessionId === after.sessionId && before.accountId === after.accountId,
    selectCharacter,
    location: { refreshToken: refreshLocation, read: readLocation },
    ...(flags.ansiblex
      ? { ansiblex: { get: getAnsiblex, refreshToken: refreshAnsiblex, sync: syncAnsiblex } }
      : {}),
    ...(flags.autoAnsiblex ? { autoAnsiblex: { trigger: triggerAuto, status: statusAuto } } : {}),
    ...(flags.onlineRoster ? { onlineRoster: { read: readOnlineRoster } } : {}),
  };
  const routes = createLocalAccountRoutes<FakeSelection, string>(deps);
  return {
    routes,
    setActive(next: FakeSelection | null) {
      active = next;
    },
    selectCharacter,
    refreshLocation,
    readLocation,
    getAnsiblex,
    refreshAnsiblex,
    syncAnsiblex,
    triggerAuto,
    statusAuto,
    readOnlineRoster,
  };
}

function find(routes: readonly ApiRoute[], method: ApiRoute["method"], path: string): ApiRoute {
  const found = routes.find((route) => route.method === method && route.path === path);
  if (found === undefined) throw new Error(`Missing route ${method} ${path}`);
  return found;
}

describe("createLocalAccountRoutes", () => {
  it.each([
    {
      name: "minimal multi-character core",
      flags: {},
      expected: [
        "GET /api/v1/sessions/current",
        `POST ${AUTH_SELECT_CHARACTER_PATH}`,
        `GET ${LOCATION_PATH}`,
      ],
    },
    {
      name: "character Ansiblex enabled",
      flags: { ansiblex: true },
      expected: [
        `GET ${JUMP_BRIDGES_PATH}`,
        `POST ${JUMP_BRIDGES_SYNC_PATH}`,
        "GET /api/v1/sessions/current",
        `POST ${AUTH_SELECT_CHARACTER_PATH}`,
        `GET ${LOCATION_PATH}`,
      ],
    },
    {
      name: "auto-sync without character Ansiblex stays unregistered",
      flags: { autoAnsiblex: true },
      expected: [
        "GET /api/v1/sessions/current",
        `POST ${AUTH_SELECT_CHARACTER_PATH}`,
        `GET ${LOCATION_PATH}`,
      ],
    },
    {
      name: "full local multi-character flags",
      flags: { ansiblex: true, autoAnsiblex: true, onlineRoster: true },
      expected: [
        `GET ${AUTH_ONLINE_ROSTER_LOCATIONS_PATH}`,
        `GET ${JUMP_BRIDGES_PATH}`,
        `POST ${JUMP_BRIDGES_SYNC_PATH}`,
        `POST ${LOCAL_AUTO_ANSIBLEX_SYNC_PATH}`,
        `GET ${LOCAL_AUTO_ANSIBLEX_SYNC_PATH}`,
        "GET /api/v1/sessions/current",
        `POST ${AUTH_SELECT_CHARACTER_PATH}`,
        `GET ${LOCATION_PATH}`,
      ],
    },
  ])("registers the exact non-duplicate route matrix for $name", ({ flags, expected }) => {
    const { routes } = makeDeps(flags);
    const keys = routes.map((route) => `${route.method} ${route.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expected);

    for (const route of routes) {
      if (route.path === "/api/v1/sessions/current") {
        expect(route.access).toBe("public");
        continue;
      }
      expect(route.access, `${route.method} ${route.path}`).toBe("session");
    }

    const originProtected = routes
      .filter((route) => route.requiresWebOrigin === true)
      .map((route) => `${route.method} ${route.path}`)
      .sort();
    const expectedOriginProtected = [
      `POST ${AUTH_SELECT_CHARACTER_PATH}`,
      ...(flags.ansiblex ? [`POST ${JUMP_BRIDGES_SYNC_PATH}`] : []),
      ...(flags.ansiblex && flags.autoAnsiblex ? [`POST ${LOCAL_AUTO_ANSIBLEX_SYNC_PATH}`] : []),
    ].sort();
    expect(originProtected).toEqual(expectedOriginProtected);

    // ADR 0028 routes outside the local multi-character core must never appear here.
    for (const forbidden of [
      "/api/health",
      "/api/v1/systems",
      "/api/v1/systems/:systemId/neighborhood",
      "/api/v1/system-activities",
      "/api/v1/sovereignties",
      "/api/v1/characters",
      "/api/v1/alliances",
      "/api/v1/characters/:characterId/contact-lists",
      "/api/v1/characters/:characterId/online-status",
      "/api/v1/characters/:characterId/waypoints",
      "/api/v1/characters/:characterId/information-windows",
    ]) {
      expect(
        routes.some((route) => route.path === forbidden),
        forbidden,
      ).toBe(false);
    }
    expect(routes.some((route) => route.method === "PUT" && route.path === JUMP_BRIDGES_PATH)).toBe(
      false,
    );
  });

  it("rejects stale old-character reads and syncs with 409 selectionChanged during switch", async () => {
    const h = makeDeps({ ansiblex: true, autoAnsiblex: true, onlineRoster: true });
    const cookies = { [SESSION_NAME]: "s1" };
    const params = { characterId: String(A) };

    h.getAnsiblex.mockImplementationOnce(() => {
      h.setActive(baseSelection({ characterId: B, generation: 1 }));
      return Promise.resolve({ bridges: [] });
    });
    const staleGetBridges = await find(h.routes, "GET", JUMP_BRIDGES_PATH).handle({
      params,
      query: {},
      cookies,
    });
    expect(staleGetBridges).toEqual({
      status: 409,
      body: { error: { code: "selectionChanged", message: "Character selection changed" } },
      noStore: true,
    });

    h.setActive(baseSelection());
    h.refreshAnsiblex.mockImplementationOnce(() => {
      h.setActive(baseSelection({ characterId: B, generation: 1 }));
      return Promise.resolve("tok-a");
    });
    const staleSyncRefresh = await find(h.routes, "POST", JUMP_BRIDGES_SYNC_PATH).handle({
      params,
      query: {},
      cookies,
    });
    expect(staleSyncRefresh.status).toBe(409);
    expect(h.syncAnsiblex).not.toHaveBeenCalled();

    h.setActive(baseSelection());
    h.syncAnsiblex.mockImplementationOnce(() => {
      h.setActive(baseSelection({ characterId: B, generation: 1 }));
      return Promise.resolve({ bridges: [] });
    });
    const staleSyncAfter = await find(h.routes, "POST", JUMP_BRIDGES_SYNC_PATH).handle({
      params,
      query: {},
      cookies,
    });
    expect(staleSyncAfter.status).toBe(409);

    h.setActive(baseSelection());
    h.refreshLocation.mockImplementationOnce(() => {
      h.setActive(baseSelection({ characterId: B, generation: 1 }));
      return Promise.resolve("tok-a");
    });
    const staleLocRefresh = await find(h.routes, "GET", LOCATION_PATH).handle({
      params,
      query: {},
      cookies,
    });
    expect(staleLocRefresh.status).toBe(409);
    expect(h.readLocation).not.toHaveBeenCalled();

    h.setActive(baseSelection());
    h.readLocation.mockImplementationOnce(() => {
      h.setActive(baseSelection({ characterId: B, generation: 1 }));
      return Promise.resolve({ status: "located", systemId: WEST });
    });
    const staleLocAfter = await find(h.routes, "GET", LOCATION_PATH).handle({
      params,
      query: {},
      cookies,
    });
    expect(staleLocAfter.status).toBe(409);

    h.setActive(baseSelection());
    h.selectCharacter.mockResolvedValueOnce("stale");
    const staleSelect = await find(h.routes, "POST", AUTH_SELECT_CHARACTER_PATH).handle({
      query: {},
      cookies,
      body: { characterId: B, generation: 0 },
    });
    expect(staleSelect.status).toBe(409);
  });

  it("keeps online-locations valid across character switches but rejects logout with 401", async () => {
    const h = makeDeps({ onlineRoster: true });
    const cookies = { [SESSION_NAME]: "s1" };
    const onlineRoute = find(h.routes, "GET", AUTH_ONLINE_ROSTER_LOCATIONS_PATH);

    h.readOnlineRoster.mockImplementationOnce(async (_before, accountStillLive) => {
      h.setActive(baseSelection({ characterId: B, generation: 1 }));
      expect(await accountStillLive()).toBe(true);
      return { kind: "ok", body: { observedAt: "2026-12-22T00:00:00.000Z", markers: [] } };
    });
    expect((await onlineRoute.handle({ query: {}, cookies })).status).toBe(200);

    h.readOnlineRoster.mockImplementationOnce(async (_before, accountStillLive) => {
      h.setActive(null);
      expect(await accountStillLive()).toBe(false);
      return { kind: "ended" };
    });
    expect((await onlineRoute.handle({ query: {}, cookies })).status).toBe(401);
  });

  it("validates inputs, rejects missing sessions/origins, and returns only declared status codes", async () => {
    const h = makeDeps({ ansiblex: true, autoAnsiblex: true, onlineRoster: true });
    const app = createHttpHandler(h.routes, { webOrigin: WEB_ORIGIN });
    const authed = { Cookie: `${SESSION_NAME}=s1`, Origin: WEB_ORIGIN };

    expect(
      (await app.request(AUTH_SELECT_CHARACTER_PATH, { method: "POST", body: "{}" })).status,
    ).toBe(403);
    expect(
      (
        await app.request(AUTH_SELECT_CHARACTER_PATH, {
          method: "POST",
          headers: { Origin: WEB_ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({ characterId: B, generation: 0 }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await app.request(AUTH_SELECT_CHARACTER_PATH, {
          method: "POST",
          headers: { ...authed, "Content-Type": "application/json" },
          body: JSON.stringify({ characterId: -1, generation: 0 }),
        })
      ).status,
    ).toBe(400);

    const cookies = { [SESSION_NAME]: "s1" };
    const checks: readonly [ApiRoute, number, number][] = [
      [
        find(h.routes, "GET", LOCATION_PATH),
        (
          await find(h.routes, "GET", LOCATION_PATH).handle({
            params: { characterId: String(A) },
            query: {},
            cookies,
          })
        ).status,
        200,
      ],
      [
        find(h.routes, "GET", LOCATION_PATH),
        (
          await find(h.routes, "GET", LOCATION_PATH).handle({
            params: { characterId: String(B) },
            query: {},
            cookies,
          })
        ).status,
        403,
      ],
      [
        find(h.routes, "GET", LOCATION_PATH),
        (
          await find(h.routes, "GET", LOCATION_PATH).handle({
            params: { characterId: "abc" },
            query: {},
            cookies,
          })
        ).status,
        403,
      ],
      [
        find(h.routes, "GET", JUMP_BRIDGES_PATH),
        (
          await find(h.routes, "GET", JUMP_BRIDGES_PATH).handle({
            params: { characterId: "abc" },
            query: {},
            cookies,
          })
        ).status,
        400,
      ],
      [
        find(h.routes, "POST", LOCAL_AUTO_ANSIBLEX_SYNC_PATH),
        (
          await find(h.routes, "POST", LOCAL_AUTO_ANSIBLEX_SYNC_PATH).handle({
            query: { x: "1" },
            cookies,
          })
        ).status,
        400,
      ],
      [
        find(h.routes, "POST", LOCAL_AUTO_ANSIBLEX_SYNC_PATH),
        (await find(h.routes, "POST", LOCAL_AUTO_ANSIBLEX_SYNC_PATH).handle({ query: {}, cookies }))
          .status,
        202,
      ],
      [
        find(h.routes, "GET", LOCAL_AUTO_ANSIBLEX_SYNC_PATH),
        (await find(h.routes, "GET", LOCAL_AUTO_ANSIBLEX_SYNC_PATH).handle({ query: {}, cookies }))
          .status,
        200,
      ],
      [
        find(h.routes, "GET", LOCAL_AUTO_ANSIBLEX_SYNC_PATH),
        (
          await find(h.routes, "GET", LOCAL_AUTO_ANSIBLEX_SYNC_PATH).handle({
            query: { x: "1" },
            cookies,
          })
        ).status,
        400,
      ],
    ];
    for (const [entry, status, expected] of checks) {
      expect(status, `${entry.method} ${entry.path}`).toBe(expected);
      expect(entry.responses, `${entry.method} ${entry.path} -> ${String(status)}`).toContain(
        status,
      );
    }

    h.syncAnsiblex.mockResolvedValueOnce(apiError("unavailable", "busy"));
    const busy = await find(h.routes, "POST", JUMP_BRIDGES_SYNC_PATH).handle({
      params: { characterId: String(A) },
      query: {},
      cookies,
    });
    expect(busy.status).toBe(503);
    expect(find(h.routes, "POST", JUMP_BRIDGES_SYNC_PATH).responses).toContain(busy.status);

    h.refreshLocation.mockResolvedValueOnce(null);
    const noToken = await find(h.routes, "GET", LOCATION_PATH).handle({
      params: { characterId: String(A) },
      query: {},
      cookies,
    });
    expect(noToken.status).toBe(503);

    h.readLocation.mockResolvedValueOnce({ status: "scopeMissing" });
    const missingScope = await find(h.routes, "GET", LOCATION_PATH).handle({
      params: { characterId: String(A) },
      query: {},
      cookies,
    });
    expect(missingScope.status).toBe(403);
  });
});
