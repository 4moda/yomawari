import { ACTIVITY_SYSTEMS_PATH } from "@yomawari/shared/activity";
import { apiError, isApiErrorResponse, type ApiErrorCode } from "@yomawari/shared/api-error";
import {
  AUTH_CALLBACK_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_ME_PATH,
  AUTH_ROSTER_PATH,
  AUTH_ROSTER_SETUP_QUERY,
  type AuthAddCharacterStartResponse,
} from "@yomawari/shared/auth";
import { DIPLOMACY_SOVEREIGNTY_PATH } from "@yomawari/shared/diplomacy";
import {
  GAME_INFORMATION_PATH,
  GAME_ONLINE_PATH,
  GAME_WAYPOINT_PATH,
} from "@yomawari/shared/game-client";
import { HEALTH_PATH } from "@yomawari/shared/health";
import { JUMP_BRIDGES_PATH, JUMP_BRIDGES_SYNC_PATH } from "@yomawari/shared/jump-bridges";
import { LOCATION_PATH } from "@yomawari/shared/location";
import { NEIGHBORHOOD_PATH, SYSTEM_SEARCH_PATH } from "@yomawari/shared/map";
import { SETTINGS_PATH } from "@yomawari/shared/settings";
import { SAVED_DATA_PATH, TERMS_ACCEPTANCE_PATH } from "@yomawari/shared/terms";
import {
  ADD_CHARACTER_STATE_PREFIX,
  type LocalAccountRoster,
} from "../presentation/identity/local-account-roster.controller";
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
import type { SavedDataController } from "../presentation/identity/saved-data.controller";
import type { SettingsController } from "../presentation/identity/settings.controller";
import type { TermsController } from "../presentation/identity/terms.controller";
import type { LocationController } from "../presentation/location/location.controller";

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

export type ApiStatus = 200 | 202 | 204 | 302 | 400 | 401 | 403 | 404 | 409 | 500 | 503;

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
  /** Reject even absent Origin for browser-only operations that require it. */
  readonly requiresWebOrigin?: true;
  /** Asked before the body is read: an answer here ends the request, null lets it on. */
  readonly refuse?: (request: ApiRequest) => Promise<ApiReply | null>;
  readonly handle: (request: ApiRequest) => Promise<ApiReply>;
}

/** The controllers, by the calls the routes make (so a spec can pass a stub). */
export interface ApiControllers {
  readonly health: HealthController;
  readonly map: Pick<MapController, "neighborhood">;
  readonly system: Pick<SystemController, "search">;
  readonly jumpBridges: Pick<JumpBridgeController, "get" | "update"> &
    Partial<Pick<JumpBridgeController, "sync">>;
  readonly auth: Pick<
    AuthController,
    "startLogin" | "callback" | "me" | "logout" | "authenticate" | "esiToken"
  >;
  readonly settings: Pick<SettingsController, "get" | "update">;
  readonly terms: Pick<TermsController, "acceptedVersion" | "accept">;
  readonly savedData: Pick<SavedDataController, "delete">;
  readonly referenceData?: ReferenceDataController;
  readonly activity: Pick<ActivityController, "systems">;
  readonly location: Pick<LocationController, "current">;
  readonly gameClient: Pick<GameClientController, "online" | "waypoint" | "information">;
}

export interface ApiRouteOptions {
  /** Secure cookies with the __Host- prefix: true when the web is served over https. */
  readonly secureCookies: boolean;
  readonly localRoster?: LocalAccountRoster;
  readonly localAccountSettings?: true;
  readonly realtime?: {
    readonly fileCookies?: (expiresAt: number) => Promise<Readonly<Record<string, string>>>;
    readonly issue: NonNullable<Parameters<AuthController["me"]>[1]>;
    readonly invalidate?: NonNullable<Parameters<AuthController["logout"]>[1]>;
    readonly closeAfterLogout?: NonNullable<Parameters<AuthController["logout"]>[3]>;
  };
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

export function checkCharacterParam(
  params: ApiRequest["params"],
  characterId: NonNullable<AuthSessionResult["characterId"]>,
): ApiReply | null {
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
}

export function statusOf(body: unknown, okStatus: 200 | 202 = 200): Exclude<ApiStatus, 204 | 302> {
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

/** The session cookie boundary and its auth/optional settings routes, without building the rest
 * of the API. The default composition still applies this same guard to its other private routes. */
export function createSessionRoutes(
  auth: Omit<ApiControllers["auth"], "esiToken">,
  settings: { readonly handlers: ApiControllers["settings"]; readonly localAccount?: true } | null,
  { secureCookies, realtime, localRoster }: ApiRouteOptions,
  terms?: ApiControllers["terms"],
) {
  // ADR 0010: with Secure, the names get the __Host- prefix, which requires Path=/.
  const prefix = secureCookies ? "__Host-" : "";
  const loginName = `${prefix}yomawari_login`;
  const addName = `${prefix}yomawari_add_character`;
  const sessionName = `${prefix}yomawari_session`;
  async function fileCookies(expiresAt: number): Promise<ApiCookie[]> {
    if (!realtime?.fileCookies) return [];
    const until = Math.min(expiresAt, Date.now() + 86_400_000);
    const values = await realtime.fileCookies(until);
    return Object.entries(values).map(([name, value]) => ({
      name,
      value,
      path: "/killmails/v1/",
      secure: true,
      maxAgeSeconds: Math.max(0, Math.floor((until - Date.now()) / 1000)),
    }));
  }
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

  const settingsResponses: readonly ApiStatus[] = settings?.localAccount
    ? [200, 400, 401, 403, 503]
    : [200, 400, 401, 403];
  const routes: readonly ApiRoute[] = [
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
        const state = query["state"];
        const add =
          state?.startsWith(ADD_CHARACTER_STATE_PREFIX) ||
          (!state && cookies[addName] !== undefined);
        if (localRoster && add) {
          const outcome = await localRoster.finish(cookies[sessionName] ?? null, {
            ...(state !== undefined ? { state } : {}),
            ...(query["code"] !== undefined ? { code: query["code"] } : {}),
          });
          const setupSession = typeof outcome === "object" ? outcome.session : undefined;
          const success =
            setupSession !== undefined || outcome === "linked" || outcome === "alreadyLinked";
          const cookiesAfter = [cookie(addName, "", 0)];
          if (setupSession) {
            cookiesAfter.push(cookie(sessionName, setupSession.secret, setupSession.maxAgeSeconds));
          }
          return {
            status: 302,
            location: localRoster.redirectAfterAdd(success),
            cookies: cookiesAfter,
            noStore: true,
          };
        }
        const result = localRoster
          ? await auth.callback(query, cookieValues(cookies), localRoster)
          : await auth.callback(query, cookieValues(cookies), undefined, {
              onEnd: realtime?.invalidate,
              afterRemoved: realtime?.closeAfterLogout,
            });
        if (isApiErrorResponse(result)) return reply(result);
        const set = [cookie(loginName, "", 0)];
        if (result.session !== null) {
          set.push(cookie(sessionName, result.session.secret, result.session.maxAgeSeconds));
          set.push(...(await fileCookies(Date.now() + result.session.maxAgeSeconds * 1000)));
        }
        return { status: 302, location: result.redirect, cookies: set, noStore: true };
      },
    },
    {
      method: "GET",
      path: AUTH_ME_PATH,
      access: "public",
      responses: [200],
      handle: async ({ cookies, query }) => {
        const issue =
          realtime === undefined
            ? undefined
            : query["v"] === undefined || query["v"] === "1"
              ? realtime.issue
              : () => null;
        const { body, clearSession } = localRoster
          ? await auth.me(cookieValues(cookies), issue, localRoster)
          : await auth.me(cookieValues(cookies), issue);
        const set = clearSession ? [cookie(sessionName, "", 0)] : [];
        set.push(...(await fileCookies(body.session ? Date.parse(body.session.expiresAt) : 0)));
        const accepted =
          terms && body.session
            ? { acceptedTermsVersion: await terms.acceptedVersion(body.session.characterId) }
            : {};
        return { status: 200, body: { ...body, ...accepted }, cookies: set, noStore: true };
      },
    },
    {
      // The handler refuses it from other origins (ADR 0010).
      method: "DELETE",
      path: AUTH_LOGOUT_PATH,
      access: "public",
      responses: [204],
      handle: async ({ cookies }) => {
        if (localRoster)
          await auth.logout(cookieValues(cookies), realtime?.invalidate, localRoster);
        else
          await auth.logout(
            cookieValues(cookies),
            realtime?.invalidate,
            undefined,
            realtime?.closeAfterLogout,
          );
        return {
          status: 204,
          cookies: [cookie(sessionName, "", 0), ...(await fileCookies(0))],
          noStore: true,
        };
      },
    },
    ...(localRoster
      ? ([
          {
            method: "GET",
            path: AUTH_ROSTER_PATH,
            access: "session",
            responses: [200, 401],
            async handle({ cookies }) {
              const roster = await localRoster.roster(cookies[sessionName] ?? null);
              return roster ? { status: 200, body: roster, noStore: true } : loginRequired(false);
            },
          },
          {
            method: "POST",
            path: AUTH_ROSTER_PATH,
            access: "session",
            responses: [202, 401, 403, 503],
            requiresWebOrigin: true,
            async handle({ cookies, query }) {
              const requestedSetup = query[AUTH_ROSTER_SETUP_QUERY.name];
              if (
                requestedSetup !== undefined &&
                (requestedSetup !== AUTH_ROSTER_SETUP_QUERY.value || !localRoster.saveBoundSession)
              ) {
                return {
                  status: 403,
                  body: apiError("forbidden", "Character setup unavailable"),
                  noStore: true,
                };
              }
              const attempt = await localRoster.start(
                cookies[sessionName] ?? null,
                requestedSetup === undefined ? "add" : "setup",
              );
              if (attempt.kind === "sessionEnded") return loginRequired(false);
              if (attempt.kind === "redirect") {
                return {
                  status: 202,
                  body: { redirect: attempt.url } satisfies AuthAddCharacterStartResponse,
                  cookies: [cookie(addName, "1", 5 * 60)],
                  noStore: true,
                };
              }
              return {
                status: 503,
                body: apiError("unavailable", "Character linking unavailable"),
                noStore: true,
              };
            },
          },
        ] satisfies ApiRoute[])
      : []),
    ...(settings === null
      ? []
      : ([
          {
            method: "GET",
            path: SETTINGS_PATH,
            access: "session",
            responses: settingsResponses,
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
              const mismatch = checkCharacterParam(params, authResult.characterId);
              if (mismatch !== null) return mismatch;
              const { body, clearSession } = await settings.handlers.get(cookieValues(cookies));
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
            ...(settings.localAccount ? { requiresWebOrigin: true as const } : {}),
            access: "session",
            responses: settingsResponses,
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
              const mismatch = checkCharacterParam(params, authResult.characterId);
              if (mismatch !== null) return mismatch;
              const { body, clearSession } = await settings.handlers.update(
                cookieValues(cookies),
                requestBody,
              );
              return {
                status: statusOf(body),
                body,
                cookies: clearSession ? [cookie(sessionName, "", 0)] : [],
                noStore: true,
              };
            },
          },
        ] satisfies ApiRoute[])),
  ];
  const protect = (routes: readonly ApiRoute[]): readonly ApiRoute[] =>
    routes.map((route) =>
      route.access === "public"
        ? route
        : {
            ...route,
            refuse: async (request: ApiRequest) =>
              (await requireSession(request)) ?? (await route.refuse?.(request)) ?? null,
          },
    );
  return { sessionName, cookie, cookieValues, fileCookies, loginRequired, protect, routes };
}

/** The routing table. No Hono here, so any handler (HTTP, serverless) can reuse it. */
export function createApiRoutes(
  controllers: ApiControllers,
  options: ApiRouteOptions,
): readonly ApiRoute[] {
  const { auth, settings, terms, savedData, jumpBridges } = controllers;
  const {
    sessionName,
    cookie,
    cookieValues,
    fileCookies,
    loginRequired,
    protect,
    routes: sessionRoutes,
  } = createSessionRoutes(
    auth,
    { handlers: settings, ...(options.localAccountSettings ? { localAccount: true } : {}) },
    options,
    terms,
  );

  /** For what needs the character's own ESI token: 401 without a session, 403 for another character. */
  const asCharacter = async (
    cookies: ApiRequest["cookies"],
    params: ApiRequest["params"],
    call: (
      esi: Awaited<ReturnType<typeof auth.esiToken>>,
      characterId: NonNullable<AuthSessionResult["characterId"]>,
    ) => unknown,
    mode: "read" | "sync" | "gameCommand" = "read",
  ): Promise<ApiReply> => {
    const { characterId, clearSession } = await auth.authenticate(cookieValues(cookies));
    if (characterId === null) return loginRequired(clearSession);
    const mismatch = checkCharacterParam(params, characterId);
    if (mismatch !== null) return mismatch;
    const esi = await auth.esiToken(cookieValues(cookies));
    // The session ended between the two reads.
    if (esi.clearSession) return loginRequired(true);
    const body = await call(esi, characterId);
    if (
      mode === "read" &&
      esi.isEsiAuthorizationCurrent &&
      !(await esi.isEsiAuthorizationCurrent())
    ) {
      // A stale request must not clear the new cookie after successful account setup.
      return loginRequired(false);
    }
    return {
      status: statusOf(body, mode === "gameCommand" ? 202 : 200),
      body,
      cookies: [],
      noStore: true,
    };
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
    ...sessionRoutes,
    {
      // The handler refuses it from other origins (ADR 0010).
      method: "PUT",
      path: TERMS_ACCEPTANCE_PATH,
      access: "session",
      responses: [200, 400, 401, 403],
      handle: async ({ params, cookies, body: requestBody }) => {
        const { characterId, clearSession } = await auth.authenticate(cookieValues(cookies));
        if (characterId === null) return loginRequired(clearSession);
        const mismatch = checkCharacterParam(params, characterId);
        if (mismatch !== null) return mismatch;
        return { ...(await reply(terms.accept(characterId, requestBody))), noStore: true };
      },
    },
    // Not for a local account of several characters: how one of them leaves it is undecided.
    ...(options.localRoster
      ? []
      : ([
          {
            // The handler refuses it from other origins (ADR 0010).
            method: "DELETE",
            path: SAVED_DATA_PATH,
            access: "session",
            responses: [204, 400, 401, 403],
            handle: async ({ params, cookies }) => {
              const { characterId, clearSession } = await auth.authenticate(cookieValues(cookies));
              if (characterId === null) return loginRequired(clearSession);
              const mismatch = checkCharacterParam(params, characterId);
              if (mismatch !== null) return mismatch;
              const deleted = await savedData.delete(
                cookieValues(cookies),
                options.realtime?.invalidate,
                options.realtime?.closeAfterLogout,
              );
              if (!deleted) return loginRequired(true);
              return {
                status: 204,
                cookies: [cookie(sessionName, "", 0), ...(await fileCookies(0))],
                noStore: true,
              };
            },
          },
        ] satisfies ApiRoute[])),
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
        const mismatch = checkCharacterParam(params, authResult.characterId);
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
        const mismatch = checkCharacterParam(params, authResult.characterId);
        if (mismatch !== null) return mismatch;
        const body = await jumpBridges.update(authResult.characterId, requestBody);
        return { status: statusOf(body), body, cookies: [], noStore: true };
      },
    },
    {
      method: "POST",
      path: JUMP_BRIDGES_SYNC_PATH,
      access: "session",
      responses: [200, 400, 401, 403, 503],
      handle: ({ params, cookies }) =>
        asCharacter(
          cookies,
          params,
          (esi, characterId) =>
            jumpBridges.sync?.(
              characterId,
              esi,
              esi.isEsiAuthorizationCurrent ??
                (async () =>
                  (await auth.authenticate(cookieValues(cookies))).characterId === characterId),
            ) ?? apiError("unavailable", "Ansiblex sync unavailable"),
          "sync",
        ),
    },
    {
      method: "GET",
      path: "/api/v1/characters",
      access: "session",
      responses: [200, 400, 401, 503],
      handle: ({ query, queries }) =>
        privateReply(
          controllers.referenceData?.profilesByName(
            queries?.["name"] ?? (query["name"] === undefined ? [] : [query["name"]]),
          ) ?? apiError("unavailable", "Data unavailable"),
        ),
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
            ? {
                status: 503,
                body: apiError("unavailable", "Access token unavailable"),
                noStore: true,
              }
            : loginRequired(result.clearSession);
        if (String(result.token.characterId) !== params?.["characterId"])
          return {
            status: 403,
            body: apiError("forbidden", "The session is another character's"),
            noStore: true,
          };
        const response = await reply(
          controllers.referenceData?.contacts(result.token) ??
            apiError("unavailable", "Data unavailable"),
        );
        if (result.isEsiAuthorizationCurrent && !(await result.isEsiAuthorizationCurrent())) {
          return loginRequired(false);
        }
        return { ...response, noStore: true };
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
      handle: () => privateReply(controllers.activity.systems()),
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
        asCharacter(
          cookies,
          params,
          (esi) => controllers.gameClient.waypoint(body, esi),
          "gameCommand",
        ),
    },
    {
      // Writes to the game client. The handler refuses it from other origins (ADR 0010).
      method: "POST",
      path: GAME_INFORMATION_PATH,
      access: "session",
      responses: [202, 400, 401, 403, 404, 503],
      handle: ({ params, cookies, body }) =>
        asCharacter(
          cookies,
          params,
          (esi) => controllers.gameClient.information(body, esi),
          "gameCommand",
        ),
    },
  ];
  return protect(routes);
}
