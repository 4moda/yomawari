import { ACTIVITY_RECENT_KILLS_PATH, ACTIVITY_SYSTEMS_PATH } from "@yomawari/shared/activity";
import { apiError, isApiErrorResponse, type ApiErrorCode } from "@yomawari/shared/api-error";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
} from "@yomawari/shared/auth";
import { DIPLOMACY_SOVEREIGNTY_PATH } from "@yomawari/shared/diplomacy";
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
import { NEIGHBORHOOD_PATH, SYSTEM_SEARCH_PATH } from "@yomawari/shared/map";
import { SETTINGS_PATH } from "@yomawari/shared/settings";
import { THREAT_GANGS_PATH } from "@yomawari/shared/threat";
import type { ActivityController } from "../presentation/activity/activity.controller";
import type { JumpBridgeController } from "../presentation/cartography/jump-bridge.controller";
import type { MapController } from "../presentation/cartography/map.controller";
import type { SystemController } from "../presentation/cartography/system.controller";
import type { ReferenceDataController } from "../presentation/diplomacy/reference-data.controller";
import type { GameClientController } from "../presentation/game-client/game-client.controller";
import type { HealthController } from "../presentation/health/health.controller";
import type {
  AuthController,
  AuthCookieValues,
  AuthSessionResult,
} from "../presentation/identity/auth.controller";
import type { SettingsController } from "../presentation/identity/settings.controller";
import type { IngestController, IngestReply } from "../presentation/ingestion/ingest.controller";
import type { IntelController } from "../presentation/intel/intel.controller";
import type { LocalController } from "../presentation/local/local.controller";
import type { LocationController } from "../presentation/location/location.controller";
import type { ThreatController } from "../presentation/threat/threat.controller";

/** What a route reads from a request. */
export interface ApiRequest {
  /** Path parameters from the route template (e.g. `:characterId`, `:systemId`). */
  readonly params?: Readonly<Record<string, string>>;
  /** One value per name; a repeated name keeps its first value. */
  readonly query: Readonly<Record<string, string>>;
  readonly queries?: Readonly<Record<string, readonly string[]>>;
  readonly cookies: Readonly<Record<string, string>>;
  /** Parsed JSON body for methods that carry one (undefined when absent or empty). */
  readonly body?: unknown;
}

export type ApiStatus = 200 | 202 | 204 | 302 | 400 | 401 | 403 | 404 | 500 | 503;

/** A cookie to set: always HttpOnly and SameSite=Lax (ADR 0010). Max-Age 0 removes it. */
export interface ApiCookie {
  readonly name: string;
  readonly value: string;
  readonly path: string;
  readonly secure: boolean;
  readonly maxAgeSeconds: number;
}

/** What the handler sends back: the status and JSON body, 204 without a body, or a redirect; and cookies to set. */
export type ApiReply = (
  | { readonly status: Exclude<ApiStatus, 204 | 302>; readonly body: unknown }
  | { readonly status: 204 }
  | { readonly status: 302; readonly location: string }
) & {
  readonly cookies?: readonly ApiCookie[];
  /** Cache-Control: no-store, for answers about the user's session. */
  readonly noStore?: boolean;
  readonly privateCache?: boolean;
};

/** One API endpoint: which request it answers and which controller call answers it. */
export interface ApiRoute {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly access: "public" | "session";
  readonly path: string;
  /** Documented HTTP status codes this route may return (checked 1-to-1 against openapi.yaml). */
  readonly responses: readonly ApiStatus[];
  /** The largest request body taken, when the handler's default is too small. */
  readonly maxBodyBytes?: number;
  /** Asked before the body is read: an answer here ends the request, null lets it on. */
  readonly refuse?: (request: ApiRequest) => Promise<ApiReply | null>;
  readonly handle: (request: ApiRequest) => Promise<ApiReply>;
}

/** The controllers, by the calls the routes make (so a spec can pass a stub). */
export interface ApiControllers {
  readonly health: HealthController;
  readonly map: Pick<MapController, "neighborhood">;
  readonly system: Pick<SystemController, "search">;
  readonly jumpBridges: Pick<JumpBridgeController, "get" | "update">;
  readonly auth: Pick<
    AuthController,
    "startLogin" | "callback" | "me" | "logout" | "authenticate" | "esiToken"
  >;
  readonly settings: Pick<SettingsController, "get" | "update">;
  readonly referenceData?: ReferenceDataController;
  readonly activity: Pick<ActivityController, "systems" | "recentKills">;
  readonly local: Pick<LocalController, "analyze">;
  readonly threat: Pick<ThreatController, "gangs">;
  readonly location: Pick<LocationController, "current">;
  readonly gameClient: Pick<GameClientController, "online" | "waypoint" | "information">;
  readonly ingest: Pick<IngestController, "refuse" | "post">;
  readonly intel: Pick<IntelController, "reports">;
}

export interface ApiRouteOptions {
  /** Secure cookies with the __Host- prefix: true when the web is served over https. */
  readonly secureCookies: boolean;
}

const STATUS_OF_ERROR: Readonly<Record<ApiErrorCode, Exclude<ApiStatus, 200 | 202 | 204 | 302>>> = {
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  internal: 500,
  unavailable: 503,
};

/** How long the login cookie lives: the user has this long at CCP. */
const LOGIN_COOKIE_SECONDS = 10 * 60;

function statusOf(body: unknown, okStatus: 200 | 202 = 200): Exclude<ApiStatus, 204 | 302> {
  return isApiErrorResponse(body) ? STATUS_OF_ERROR[body.error.code] : okStatus;
}

/**
 * 200 for a result; the error's status for an ApiErrorResponse. Takes a controller's result or
 * its promise. A success body must never have a top-level `error` key.
 */
async function reply(result: unknown): Promise<ApiReply> {
  const body: unknown = await result;
  return { status: statusOf(body), body };
}

async function privateReply(result: unknown): Promise<ApiReply> {
  const response = await reply(result);
  return response.status === 200
    ? { ...response, privateCache: true }
    : { ...response, noStore: true };
}

/** The routing table. No Hono here, so any handler (HTTP, serverless) can reuse it. */
export function createApiRoutes(
  controllers: ApiControllers,
  { secureCookies }: ApiRouteOptions,
): readonly ApiRoute[] {
  const { auth, settings, jumpBridges } = controllers;
  // ADR 0010: with Secure, the names get the __Host- prefix, which requires Path=/.
  const prefix = secureCookies ? "__Host-" : "";
  const loginName = `${prefix}yomawari_login`;
  const sessionName = `${prefix}yomawari_session`;
  const cookie = (name: string, value: string, maxAgeSeconds: number): ApiCookie => ({
    name,
    value,
    path: name === loginName && !secureCookies ? "/api/auth" : "/",
    secure: secureCookies,
    maxAgeSeconds,
  });
  const cookieValues = (cookies: ApiRequest["cookies"]): AuthCookieValues => ({
    login: cookies[loginName],
    session: cookies[sessionName],
  });

  const loginRequired = (clearSession: boolean): ApiReply => ({
    status: 401,
    body: apiError("unauthorized", "Login required"),
    cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
    noStore: true,
  });

  const requireSession: NonNullable<ApiRoute["refuse"]> = async ({ cookies }) => {
    const { characterId, clearSession } = await auth.authenticate(cookieValues(cookies));
    return characterId === null ? loginRequired(clearSession) : null;
  };

  const ingestReply = ({ body, clearSession }: IngestReply): ApiReply => ({
    status: statusOf(body),
    body,
    cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
    noStore: true,
  });

  const checkOwnerParam = (
    params: ApiRequest["params"],
    characterId: NonNullable<AuthSessionResult["characterId"]>,
  ): ApiReply | null => {
    const raw = params?.["characterId"];
    if (raw === undefined || !/^[1-9]\d*$/.test(raw)) {
      return {
        status: 400,
        body: apiError("badRequest", "characterId must be a positive integer"),
        cookies: [],
        noStore: true,
      };
    }
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed)) {
      return {
        status: 400,
        body: apiError("badRequest", "characterId must be a positive integer"),
        cookies: [],
        noStore: true,
      };
    }
    if (parsed !== characterId) {
      return {
        status: 403,
        body: apiError("forbidden", "The session is another character's"),
        cookies: [],
        noStore: true,
      };
    }
    return null;
  };

  /** For what needs the character's own ESI token: 401 without a session, 403 for another character. */
  const asCharacter = async (
    cookies: ApiRequest["cookies"],
    params: ApiRequest["params"],
    call: (
      esi: Awaited<ReturnType<typeof auth.esiToken>>,
      characterId: NonNullable<AuthSessionResult["characterId"]>,
    ) => unknown,
    okStatus: 200 | 202 = 200,
  ): Promise<ApiReply> => {
    const { characterId, clearSession } = await auth.authenticate(cookieValues(cookies));
    if (characterId === null) return loginRequired(clearSession);
    const mismatch = checkOwnerParam(params, characterId);
    if (mismatch !== null) return mismatch;
    const esi = await auth.esiToken(cookieValues(cookies));
    // The session ended between the two reads.
    if (esi.clearSession) return loginRequired(true);
    const body = await call(esi, characterId);
    return { status: statusOf(body, okStatus), body, cookies: [], noStore: true };
  };

  const routes: readonly ApiRoute[] = [
    {
      method: "GET",
      path: HEALTH_PATH,
      access: "public",
      responses: [200],
      handle: () =>
        Promise.resolve({ status: 200, body: controllers.health.check(), noStore: true }),
    },
    {
      method: "GET",
      path: NEIGHBORHOOD_PATH,
      access: "session",
      responses: [200, 400, 401, 404],
      handle: async ({ params, query, cookies }) => {
        const withSystem = { ...query, system: params?.["systemId"] ?? "" };
        if (cookies[sessionName] === undefined || query["jumpBridges"] === "false") {
          return reply(controllers.map.neighborhood(withSystem));
        }
        const authResult = await auth.authenticate(cookieValues(cookies));
        const body = await controllers.map.neighborhood(
          withSystem,
          authResult.characterId ?? undefined,
        );
        return {
          status: statusOf(body),
          body,
          ...(authResult.clearSession ? { cookies: [cookie(sessionName, "", 0)] } : {}),
          noStore: true,
        };
      },
    },
    {
      method: "GET",
      path: SYSTEM_SEARCH_PATH,
      access: "session",
      responses: [200, 400, 401],
      handle: ({ query }) => reply(controllers.system.search(query)),
    },
    {
      method: "GET",
      path: AUTH_LOGIN_PATH,
      access: "public",
      responses: [302, 503],
      handle: () => {
        const start = auth.startLogin();
        if (isApiErrorResponse(start)) return reply(start);
        return Promise.resolve({
          status: 302,
          location: start.redirect,
          cookies: [cookie(loginName, start.loginCookie, LOGIN_COOKIE_SECONDS)],
          noStore: true,
        });
      },
    },
    {
      method: "GET",
      path: AUTH_CALLBACK_PATH,
      access: "public",
      responses: [302, 503],
      handle: async ({ query, cookies }) => {
        const result = await auth.callback(query, cookieValues(cookies));
        if (isApiErrorResponse(result)) return reply(result);
        const set = [cookie(loginName, "", 0)];
        if (result.session !== null) {
          set.push(cookie(sessionName, result.session.secret, result.session.maxAgeSeconds));
        }
        return { status: 302, location: result.redirect, cookies: set, noStore: true };
      },
    },
    {
      method: "GET",
      path: AUTH_ME_PATH,
      access: "public",
      responses: [200],
      handle: async ({ cookies }) => {
        const { body, clearSession } = await auth.me(cookieValues(cookies));
        const set = clearSession ? [cookie(sessionName, "", 0)] : [];
        return { status: 200, body, cookies: set, noStore: true };
      },
    },
    {
      // The handler refuses it from other origins (ADR 0010).
      method: "DELETE",
      path: AUTH_LOGOUT_PATH,
      access: "public",
      responses: [204],
      handle: async ({ cookies }) => {
        await auth.logout(cookieValues(cookies));
        return {
          status: 204,
          cookies: [cookie(sessionName, "", 0)],
          noStore: true,
        };
      },
    },
    {
      method: "GET",
      path: SETTINGS_PATH,
      access: "session",
      responses: [200, 400, 401, 403],
      handle: async ({ params, cookies }) => {
        const authResult = await auth.authenticate(cookieValues(cookies));
        if (authResult.characterId === null) {
          return {
            status: 401,
            body: apiError("unauthorized", "Login required"),
            cookies: authResult.clearSession ? [cookie(sessionName, "", 0)] : [],
            noStore: true,
          };
        }
        const mismatch = checkOwnerParam(params, authResult.characterId);
        if (mismatch !== null) return mismatch;
        const { body, clearSession } = await settings.get(cookieValues(cookies));
        return {
          status: statusOf(body),
          body,
          cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
          noStore: true,
        };
      },
    },
    {
      // The handler refuses it from other origins (ADR 0010).
      method: "PUT",
      path: SETTINGS_PATH,
      access: "session",
      responses: [200, 400, 401, 403],
      handle: async ({ params, cookies, body: requestBody }) => {
        const authResult = await auth.authenticate(cookieValues(cookies));
        if (authResult.characterId === null) {
          return {
            status: 401,
            body: apiError("unauthorized", "Login required"),
            cookies: authResult.clearSession ? [cookie(sessionName, "", 0)] : [],
            noStore: true,
          };
        }
        const mismatch = checkOwnerParam(params, authResult.characterId);
        if (mismatch !== null) return mismatch;
        const { body, clearSession } = await settings.update(cookieValues(cookies), requestBody);
        return {
          status: statusOf(body),
          body,
          cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
          noStore: true,
        };
      },
    },
    {
      method: "GET",
      path: JUMP_BRIDGES_PATH,
      access: "session",
      responses: [200, 400, 401, 403],
      handle: async ({ params, cookies }) => {
        const authResult = await auth.authenticate(cookieValues(cookies));
        if (authResult.characterId === null) {
          return {
            status: 401,
            body: apiError("unauthorized", "Login required"),
            cookies: authResult.clearSession ? [cookie(sessionName, "", 0)] : [],
            noStore: true,
          };
        }
        const mismatch = checkOwnerParam(params, authResult.characterId);
        if (mismatch !== null) return mismatch;
        const body = await jumpBridges.get(authResult.characterId);
        return { status: statusOf(body), body, cookies: [], noStore: true };
      },
    },
    {
      // The handler refuses it from other origins (ADR 0010).
      method: "PUT",
      path: JUMP_BRIDGES_PATH,
      access: "session",
      responses: [200, 400, 401, 403],
      handle: async ({ params, cookies, body: requestBody }) => {
        const authResult = await auth.authenticate(cookieValues(cookies));
        if (authResult.characterId === null) {
          return {
            status: 401,
            body: apiError("unauthorized", "Login required"),
            cookies: authResult.clearSession ? [cookie(sessionName, "", 0)] : [],
            noStore: true,
          };
        }
        const mismatch = checkOwnerParam(params, authResult.characterId);
        if (mismatch !== null) return mismatch;
        const body = await jumpBridges.update(authResult.characterId, requestBody);
        return { status: statusOf(body), body, cookies: [], noStore: true };
      },
    },
    {
      method: "GET",
      path: "/api/v1/characters/:characterId",
      access: "session",
      responses: [200, 401, 404, 503],
      handle: ({ params }) => {
        const id = Number(params?.["characterId"]);
        return Number.isSafeInteger(id) && id > 0
          ? privateReply(
              controllers.referenceData?.profile(id) ?? apiError("unavailable", "Data unavailable"),
            )
          : reply(apiError("notFound", "Character not found"));
      },
    },
    {
      method: "GET",
      path: "/api/v1/characters/:characterId/contact-lists",
      access: "session",
      responses: [200, 401, 403, 503],
      handle: async ({ params, cookies }) => {
        const result = await auth.esiToken(cookieValues(cookies));
        if (result.token === null)
          return result.refreshFailed
            ? { status: 503, body: apiError("unavailable", "Access token unavailable") }
            : loginRequired(result.clearSession);
        if (String(result.token.characterId) !== params?.["characterId"])
          return { status: 403, body: apiError("forbidden", "The session is another character's") };
        return privateReply(
          controllers.referenceData?.contacts(result.token) ??
            apiError("unavailable", "Data unavailable"),
        );
      },
    },
    {
      method: "GET",
      path: "/api/v1/alliances",
      access: "session",
      responses: [200, 400, 401, 503],
      handle: ({ query, queries }) => {
        const values = queries?.["id"] ?? (query["id"] === undefined ? [] : [query["id"]]);
        const ids = values.map(Number);
        if (
          ids.length === 0 ||
          ids.length > 50 ||
          values.some((v) => !/^[1-9]\d*$/.test(v)) ||
          ids.some((id) => !Number.isSafeInteger(id))
        )
          return reply(apiError("badRequest", "id must contain 1 to 50 positive integers"));
        return privateReply(
          controllers.referenceData?.alliances(ids) ?? apiError("unavailable", "Data unavailable"),
        );
      },
    },
    {
      method: "GET",
      path: DIPLOMACY_SOVEREIGNTY_PATH,
      access: "session",
      responses: [200, 401, 503],
      handle: () =>
        privateReply(
          controllers.referenceData?.sovereignties() ?? apiError("unavailable", "Data unavailable"),
        ),
    },
    {
      method: "GET",
      path: ACTIVITY_SYSTEMS_PATH,
      access: "session",
      responses: [200, 401, 503],
      handle: () => reply(controllers.activity.systems()),
    },
    {
      method: "GET",
      path: ACTIVITY_RECENT_KILLS_PATH,
      access: "session",
      responses: [200, 400, 401, 503],
      handle: async ({ query, cookies }) => {
        // Logged in, the viewer's friends are counted apart.
        const { token, clearSession } = await auth.esiToken(cookieValues(cookies));
        const body = await controllers.activity.recentKills(query, token);
        return {
          status: statusOf(body),
          body,
          cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
          noStore: true,
        };
      },
    },
    {
      // The handler refuses it from other origins (ADR 0010).
      method: "POST",
      path: LOCAL_ANALYZE_PATH,
      access: "session",
      responses: [200, 400, 401, 503],
      handle: async ({ cookies, body: requestBody }) => {
        const { token, clearSession } = await auth.esiToken(cookieValues(cookies));
        const body = await controllers.local.analyze(requestBody, token);
        return {
          status: statusOf(body),
          body,
          cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
          noStore: true,
        };
      },
    },
    {
      method: "GET",
      path: THREAT_GANGS_PATH,
      access: "session",
      responses: [200, 401, 503],
      handle: async ({ cookies }) => {
        // Logged in, the viewer's own intel is used and their friends are left out.
        const { token, clearSession } = await auth.esiToken(cookieValues(cookies));
        const body = await controllers.threat.gangs(token);
        return {
          status: statusOf(body),
          body,
          cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
          noStore: true,
        };
      },
    },
    {
      method: "GET",
      path: LOCATION_PATH,
      access: "session",
      responses: [200, 400, 401, 403, 503],
      handle: ({ params, cookies }) =>
        asCharacter(cookies, params, (esi) => controllers.location.current(esi)),
    },
    {
      method: "GET",
      path: GAME_ONLINE_PATH,
      access: "session",
      responses: [200, 400, 401, 403],
      handle: ({ params, cookies }) =>
        asCharacter(cookies, params, (esi) => controllers.gameClient.online(esi)),
    },
    {
      // Writes to the game client. The handler refuses it from other origins (ADR 0010).
      method: "POST",
      path: GAME_WAYPOINT_PATH,
      access: "session",
      responses: [202, 400, 401, 403, 404, 503],
      handle: ({ params, cookies, body }) =>
        asCharacter(cookies, params, (esi) => controllers.gameClient.waypoint(body, esi), 202),
    },
    {
      // Writes to the game client. The handler refuses it from other origins (ADR 0010).
      method: "POST",
      path: GAME_INFORMATION_PATH,
      access: "session",
      responses: [202, 400, 401, 403, 404, 503],
      handle: ({ params, cookies, body }) =>
        asCharacter(cookies, params, (esi) => controllers.gameClient.information(body, esi), 202),
    },
    {
      method: "GET",
      path: INTEL_REPORTS_PATH,
      access: "session",
      responses: [200, 400, 401],
      handle: async ({ query, cookies }) => {
        const { characterId, clearSession } = await auth.authenticate(cookieValues(cookies));
        if (characterId === null) {
          return {
            status: 401,
            body: apiError("unauthorized", "Login required"),
            cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
            noStore: true,
          };
        }
        // The token is to read the viewer's contacts with; without one nobody is a friend.
        const esi = await auth.esiToken(cookieValues(cookies));
        const body = await controllers.intel.reports(query, characterId, esi.token);
        return {
          status: statusOf(body),
          body,
          cookies: esi.clearSession ? [cookie(sessionName, "", 0)] : [],
          noStore: true,
        };
      },
    },
    {
      // The handler refuses it from other origins (ADR 0010).
      method: "POST",
      path: INGEST_EVENTS_PATH,
      access: "session",
      responses: [200, 400, 401],
      maxBodyBytes: INGEST_MAX_BODY_BYTES,
      // The body is large: without a login it is not even read.
      refuse: async ({ cookies }) => {
        const refusal = await controllers.ingest.refuse(cookieValues(cookies));
        return refusal === null ? null : ingestReply(refusal);
      },
      handle: async ({ cookies, body }) =>
        ingestReply(await controllers.ingest.post(cookieValues(cookies), body)),
    },
  ];
  return routes.map((route) =>
    route.access === "public"
      ? route
      : {
          ...route,
          refuse: async (request) =>
            (await requireSession(request)) ?? (await route.refuse?.(request)) ?? null,
        },
  );
}
