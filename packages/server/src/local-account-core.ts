import { apiError, isApiErrorResponse } from "@yomawari/shared/api-error";
import {
  AUTH_FAILED_QUERY,
  AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
  AUTH_SELECT_CHARACTER_PATH,
  type AuthOnlineRosterLocationsResponse,
} from "@yomawari/shared/auth";
import {
  createSettings,
  InvalidSettingsError,
} from "@yomawari/shared/domain/identity/settings.entity";
import { startSession } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  AUTO_ANSIBLEX_MEMBERS_MAX,
  JUMP_BRIDGES_PATH,
  JUMP_BRIDGES_SYNC_PATH,
  LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
  type AnsiblexAutoSyncStatusResponse,
} from "@yomawari/shared/jump-bridges";
import { LOCATION_PATH } from "@yomawari/shared/location";
import type { KillmailFiles } from "./application/activity/killmail-files.port";
import { ANSIBLEX_SCOPES } from "./application/cartography/ansiblex-source.port";
import { JUMP_GRAPH_TOKEN } from "./application/cartography/star-map.port";
import { ESI_SCOPE_READ_ONLINE, type GameClient } from "./application/game-client/game-client.port";
import { ESI_SCOPE_READ_LOCATION } from "./application/location/location-source.port";
import { AccountGrantTokenUseCase } from "./application/identity/account-grant-token.usecase";
import { EVE_SSO_TOKEN } from "./application/identity/eve-sso.port";
import { redeemVerifiedLogin } from "./application/identity/login.usecase";
import { REFRESH_TOKEN_PROTECTOR_TOKEN } from "./application/identity/refresh-token-protector.port";
import { SESSION_SECRETS_TOKEN } from "./application/identity/session-secrets.port";
import { GET_PLAYER_LOCATION_USECASE_TOKEN } from "./application/location/get-player-location.usecase";
import type { AppAuth } from "./composition-root";
import { createLocalAnsiblexAutoSync } from "./composition/local-account-ansiblex-auto.registry";
import { createLocalAccountAnsiblex } from "./composition/local-account-ansiblex.registry";
import { localAddCharacter } from "./composition/local-account-roster.registry";
import type { Container } from "./di/container";
import {
  createSessionRoutes,
  type ApiControllers,
  type ApiReply,
  type ApiRoute,
  checkCharacterParam,
  statusOf,
} from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { createNodeHttpServer, mountLatestKillmailFile } from "./handler/local-http.handler";
import {
  SqliteAccountAuthRepository,
  type LocalAccountSelection,
} from "./infrastructure/identity/account/sqlite-account-auth.repository";
import { SqliteAccountGrantRepository } from "./infrastructure/identity/account/sqlite-account-grant.repository";
import { SqliteAccountRepository } from "./infrastructure/identity/account/sqlite-account.repository";
import {
  localAccountSettingsOwner,
  SqliteSettingsRepository,
} from "./infrastructure/identity/settings/sqlite-settings.repository";
import { parseSettingsUpdateBody, settingsDto } from "./presentation/identity/settings.controller";
import { SQLITE_DATABASE_TOKEN } from "./infrastructure/identity/sqlite-database.loader";
import { pendingLogin } from "./presentation/identity/auth.controller";
import type { LocalAccountRoster } from "./presentation/identity/local-account-roster.controller";

// Each verified candidate can require one refresh and up to two reads. Refuse rather than
// implying that a partial roster above this fixture limit is the answer. No background retries.
const MAX_ONLINE_ROSTER = 8;
const onlineLocationScopes = (scopes: readonly string[]) =>
  scopes.includes(ESI_SCOPE_READ_ONLINE) && scopes.includes(ESI_SCOPE_READ_LOCATION);

type OnlineMarker = AuthOnlineRosterLocationsResponse["markers"][number];

export type LocalAccountCoreOptions = Pick<AppAuth, "webUrl" | "secureCookies"> & {
  readonly experimentalSharedSettings?: true;
  readonly experimentalCharacterAnsiblex?: true;
  readonly experimentalAutoAnsiblex?: { readonly nowMs?: () => number };
  readonly experimentalStaticUniverseMap?: true;
  readonly experimentalLatestSnapshot?: Pick<KillmailFiles, "latestKillmails">;
  readonly experimentalRosterOnline?: Pick<GameClient, "isOnline">;
  readonly experimentalBrowserIntel?: true;
};

/** Explicit isolated local core. It does not resolve or mount the default app/transport. */
export function createLocalAccountCore(
  container: Container,
  {
    webUrl,
    secureCookies,
    experimentalSharedSettings,
    experimentalCharacterAnsiblex,
    experimentalAutoAnsiblex,
    experimentalStaticUniverseMap,
    experimentalLatestSnapshot,
    experimentalBrowserIntel,
    experimentalRosterOnline,
  }: LocalAccountCoreOptions,
) {
  const sso = container.resolve(EVE_SSO_TOKEN);
  if (sso === null) throw new Error("Local account core needs SSO.");
  const db = container.resolve(SQLITE_DATABASE_TOKEN);
  const settingsStore = experimentalSharedSettings ? new SqliteSettingsRepository(db) : null;
  const protector = container.resolve(REFRESH_TOKEN_PROTECTOR_TOKEN);
  const secrets = container.resolve(SESSION_SECRETS_TOKEN);
  const location = container.resolve(GET_PLAYER_LOCATION_USECASE_TOKEN);
  const store = new SqliteAccountAuthRepository(db, protector);
  store.enableSelection();
  const accounts = new SqliteAccountRepository(db);
  const sessionReader = {
    accountOf: async (id: LocalAccountSelection["sessionId"]) =>
      (await store.selection(id))?.accountId ?? null,
  };
  const add = localAddCharacter(sso, sessionReader, store, accounts);
  const grants = new SqliteAccountGrantRepository(db, protector);
  const tokens = new AccountGrantTokenUseCase(sessionReader, grants, sso);
  const rosterOnline =
    experimentalStaticUniverseMap === true ? experimentalRosterOnline : undefined;
  const markerSystems = new Set(
    rosterOnline === undefined
      ? []
      : container
          .resolve(JUMP_GRAPH_TOKEN)
          .systems()
          .filter(({ position2D }) => position2D !== null)
          .map(({ id }) => id),
  );

  const current = (secret: string | null | undefined) =>
    secret ? store.selection(secrets.idOf(secret)) : Promise.resolve(null);
  const stillCurrent = (before: LocalAccountSelection) => store.isSelectionCurrent(before);
  const rootUrl = () => new URL("/", webUrl);
  const roster: LocalAccountRoster = {
    redirectAfterAdd(success) {
      const url = rootUrl();
      if (!success) url.searchParams.set("addCharacter", "failed");
      return url.href;
    },
    hasBinding: async (session) => (await store.selection(session.id)) !== null,
    bindVerifiedSession: () => Promise.reject(new Error("Legacy session binding disabled.")),
    revoke: (id) => store.revokeSelection(id),
    async start(secret) {
      const before = await current(secret);
      return before ? add.start(before.sessionId) : { kind: "sessionEnded" };
    },
    async finish(secret, input) {
      const before = await current(secret);
      return before ? add.finish(before.sessionId, input) : "sessionEnded";
    },
    async roster(secret) {
      const before = await current(secret);
      if (!before) return null;
      const account = await accounts.get(before.accountId);
      if (account === null || !account.characterIds.includes(before.characterId)) return null;
      const characters = await Promise.all(
        account.characterIds.map(async (characterId) => ({
          characterId,
          characterName: await store.memberName(before.accountId, characterId),
        })),
      );
      if (!(await stillCurrent(before))) return null;
      return { activeCharacterId: before.characterId, characters };
    },
  };
  const auth: Omit<ApiControllers["auth"], "esiToken"> = {
    startLogin() {
      const attempt = sso.startLogin();
      return { redirect: attempt.url, loginCookie: `${attempt.state}.${attempt.codeVerifier}` };
    },
    async callback(query, cookies) {
      const failure = rootUrl();
      failure.searchParams.set(AUTH_FAILED_QUERY.name, AUTH_FAILED_QUERY.value);
      try {
        const result = await redeemVerifiedLogin(sso, {
          code: query["code"],
          state: query["state"],
          pending: pendingLogin(cookies.login),
        });
        if (result.kind === "verified") {
          const secret = secrets.newSecret();
          const session = startSession({
            ...result.login,
            id: secrets.idOf(secret),
            createdAt: new Date(),
          });
          await store.seedSelection(
            session,
            result.login.characterOwnerHash,
            cookies.session ? secrets.idOf(cookies.session) : null,
            settingsStore === null
              ? undefined
              : (id, character) => {
                  settingsStore.initializeAccount(id, character);
                  return undefined;
                },
          );
          return {
            redirect: rootUrl().href,
            session: {
              secret,
              maxAgeSeconds: Math.floor((session.expiresAt.getTime() - Date.now()) / 1000),
            },
          };
        }
      } catch {
        console.warn("Local switch fixture login failed (event=account_session_seed_failed)");
      }
      return { redirect: failure.href, session: null };
    },
    async me(cookies) {
      const selected = await current(cookies.session);
      return {
        body: {
          loginAvailable: true,
          ...(selected
            ? {
                rosterAvailable: true as const,
                selectionGeneration: selected.generation,
                ...(settingsStore !== null ? { sharedSettingsAvailable: true as const } : {}),
                ...(experimentalStaticUniverseMap === true
                  ? {
                      staticUniverseMapAvailable: true as const,
                      ...(rosterOnline !== undefined
                        ? { onlineRosterLocationsAvailable: true as const }
                        : {}),
                      ...(rosterOnline !== undefined &&
                      settingsStore !== null &&
                      experimentalBrowserIntel
                        ? { browserIntelAvailable: true as const }
                        : {}),
                      ...(experimentalLatestSnapshot !== undefined
                        ? { latestSnapshotAvailable: true as const }
                        : {}),
                    }
                  : {}),
                ...(experimentalCharacterAnsiblex
                  ? {
                      characterAnsiblexAvailable: true as const,
                      ...(experimentalAutoAnsiblex === undefined
                        ? {}
                        : { autoAnsiblexAvailable: true as const }),
                    }
                  : {}),
              }
            : {}),
          session:
            selected === null
              ? null
              : {
                  characterId: selected.characterId,
                  characterName: selected.characterName,
                  scopes: [...selected.scopes],
                  createdAt: new Date(selected.createdAtMs).toISOString(),
                  expiresAt: new Date(selected.expiresAtMs).toISOString(),
                },
        },
        clearSession: selected === null && cookies.session !== undefined,
      };
    },
    async logout(cookies) {
      if (cookies.session) await store.revokeSelection(secrets.idOf(cookies.session));
    },
    async authenticate(cookies) {
      const selected = await current(cookies.session);
      return {
        characterId: selected?.characterId ?? null,
        clearSession: selected === null && cookies.session !== undefined,
      };
    },
  };
  const session = createSessionRoutes(
    auth,
    settingsStore
      ? {
          handlers: localAccountSettings(settingsStore, current),
          localAccount: true,
        }
      : null,
    { secureCookies, localRoster: roster },
  );
  const { sessionName } = session;
  const ansiblex = experimentalCharacterAnsiblex
    ? createLocalAccountAnsiblex(container, db, store, experimentalAutoAnsiblex !== undefined)
    : null;
  const ansiblexRoutes: readonly ApiRoute[] =
    ansiblex === null
      ? []
      : [
          {
            method: "GET",
            path: JUMP_BRIDGES_PATH,
            access: "session",
            responses: [200, 400, 401, 403, 409],
            async handle({ cookies, params }) {
              const before = await current(cookies[sessionName]);
              if (!before) return ended();
              const mismatch = checkCharacterParam(params, before.characterId);
              if (mismatch) return mismatch;
              const result = await ansiblex.get(before.characterId);
              if (!(await stillCurrent(before))) return stale();
              return { status: 200, body: result, noStore: true };
            },
          },
          {
            method: "POST",
            path: JUMP_BRIDGES_SYNC_PATH,
            access: "session",
            requiresWebOrigin: true,
            maxBodyBytes: 1024,
            responses: [200, 400, 401, 403, 409, 503],
            async handle({ cookies, params }) {
              const before = await current(cookies[sessionName]);
              if (!before) return ended();
              const mismatch = checkCharacterParam(params, before.characterId);
              if (mismatch) return mismatch;
              try {
                const token = await tokens.refresh(before, before.characterId);
                if (!(await stillCurrent(before))) return stale();
                if (!token) return failure(503, "unavailable", "Ansiblex sync unavailable");
                const result = await ansiblex.sync(before, token);
                // A response can become stale after a valid commit. Discard it; never undo the write.
                if (!(await stillCurrent(before))) return stale();
                return { status: statusOf(result), body: result, noStore: true };
              } catch {
                return failure(503, "unavailable", "Ansiblex sync unavailable");
              }
            },
          },
        ];
  const triggerAutoAnsiblex =
    ansiblex !== null && experimentalAutoAnsiblex !== undefined
      ? createLocalAnsiblexAutoSync(
          store,
          accounts,
          tokens,
          ansiblex,
          experimentalAutoAnsiblex.nowMs ?? Date.now,
        )
      : null;
  const autoAnsiblexRoutes: readonly ApiRoute[] =
    triggerAutoAnsiblex === null || ansiblex === null
      ? []
      : [
          {
            method: "POST",
            path: LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
            access: "session",
            requiresWebOrigin: true,
            maxBodyBytes: 128,
            responses: [202, 400, 401, 403],
            async handle({ cookies, body, query }) {
              const sponsor = await current(cookies[sessionName]);
              if (!sponsor) return ended();
              if (body !== undefined || Object.keys(query).length !== 0)
                return failure(400, "badRequest", "Ansiblex auto-sync does not accept inputs");
              triggerAutoAnsiblex(sponsor);
              return { status: 202, body: null, noStore: true };
            },
          },
          {
            method: "GET",
            path: LOCAL_AUTO_ANSIBLEX_SYNC_PATH,
            access: "session",
            responses: [200, 400, 401, 503],
            async handle({ cookies, query }) {
              try {
                const sponsor = await current(cookies[sessionName]);
                if (!sponsor) return ended();
                if (Object.keys(query).length !== 0)
                  return failure(400, "badRequest", "Ansiblex status does not accept inputs");
                const account = await accounts.get(sponsor.accountId);
                if (!account) return ended();
                if (account.characterIds.length > AUTO_ANSIBLEX_MEMBERS_MAX)
                  return failure(503, "unavailable", "Ansiblex status unavailable");
                const characters = await Promise.all(
                  account.characterIds.map(async (characterId) => {
                    const characterName = await store.memberName(sponsor.accountId, characterId);
                    const scopeAvailable = await store.isGrantAuthorized(
                      sponsor,
                      characterId,
                      ANSIBLEX_SCOPES,
                    );
                    const saved = await ansiblex.evidence(characterId);
                    return {
                      characterId,
                      characterName,
                      scopeAvailable,
                      lastVerified:
                        saved === undefined
                          ? null
                          : {
                              at: new Date(saved.lastVerifiedSyncAtMs).toISOString(),
                              bridgeCount: saved.bridges.length,
                            },
                    };
                  }),
                );
                if ((await store.accountOf(sponsor.sessionId)) !== sponsor.accountId)
                  return ended();
                const body: AnsiblexAutoSyncStatusResponse = { characters };
                return { status: 200, body, noStore: true };
              } catch {
                return failure(503, "unavailable", "Ansiblex status unavailable");
              }
            },
          },
        ];
  const onlineRosterRoute: ApiRoute | null =
    rosterOnline === undefined
      ? null
      : {
          method: "GET",
          path: AUTH_ONLINE_ROSTER_LOCATIONS_PATH,
          access: "session",
          responses: [200, 401, 503],
          async handle({ cookies }) {
            try {
              const before = await current(cookies[sessionName]);
              if (!before) return ended();
              const account = await accounts.get(before.accountId);
              if (!account || !account.characterIds.includes(before.characterId)) return ended();
              if (account.characterIds.length > MAX_ONLINE_ROSTER)
                return failure(503, "unavailable", "Online roster is too large for this preview");
              const accountStillLive = async () => {
                const after = await current(cookies[sessionName]);
                // Markers belong to this browser/account, not the selected actor or generation.
                return (
                  after?.sessionId === before.sessionId && after.accountId === before.accountId
                );
              };
              const observedAt = new Date().toISOString();
              const markers = await Promise.all(
                account.characterIds.map(async (characterId): Promise<OnlineMarker | null> => {
                  try {
                    const key = { accountId: before.accountId, characterId };
                    const grant = await grants.metadata(key);
                    if (!grant || !onlineLocationScopes(grant.scopes)) return null;
                    const token = await tokens.refresh(before, characterId);
                    if (!token || !onlineLocationScopes(token.scopes)) return null;
                    const online: unknown = await rosterOnline.isOnline(
                      characterId,
                      token.accessToken,
                    );
                    if (online !== true) return null;
                    if (!(await accountStillLive())) return null;
                    const point = await location.execute(token);
                    if (point.status !== "located" || !markerSystems.has(point.systemId))
                      return null;
                    const characterName = await store.memberName(before.accountId, characterId);
                    const owned = await grants.metadata(key);
                    if (!owned || !onlineLocationScopes(owned.scopes)) return null;
                    // Compare only marker members of this verified account. A corrupt/unavailable
                    // saved observation is unknown, not absence, and never hides a valid marker.
                    const evidence = await ansiblex?.evidence(characterId).catch(() => undefined);
                    return {
                      characterId,
                      characterName,
                      systemId: point.systemId,
                      ...(evidence === undefined ? {} : { ansiblex: evidence }),
                    };
                  } catch {
                    // No last-known fallback or error detail, even when other members still qualify.
                    return null;
                  }
                }),
              );
              if (!(await accountStillLive())) return ended();
              const body: AuthOnlineRosterLocationsResponse = {
                observedAt,
                markers: markers.filter((marker) => marker !== null),
              };
              return { status: 200, body, noStore: true };
            } catch {
              return failure(503, "unavailable", "Online roster unavailable");
            }
          },
        };
  const routes: ApiRoute[] = [
    ...(onlineRosterRoute === null ? [] : [onlineRosterRoute]),
    ...ansiblexRoutes,
    ...autoAnsiblexRoutes,
    ...session.protect(session.routes),
    {
      method: "POST",
      path: AUTH_SELECT_CHARACTER_PATH,
      access: "session",
      requiresWebOrigin: true,
      maxBodyBytes: 1024,
      responses: [204, 400, 401, 403, 409],
      async handle({ cookies, body }) {
        const selection = await current(cookies[sessionName]);
        if (!selection) return ended();
        const parsed = parseSelection(body);
        if (parsed === null) return failure(400, "badRequest", "Invalid character selection");
        const result = await store.select(
          selection.sessionId,
          toCharacterId(parsed.characterId),
          parsed.generation,
        );
        if (result === "selected") return { status: 204, noStore: true };
        if (result === "ended") return ended();
        if (result === "stale") return stale();
        return failure(403, "forbidden", "Character is not available to this account");
      },
    },
    {
      method: "GET",
      path: LOCATION_PATH,
      access: "session",
      responses: [200, 401, 403, 409, 503],
      async handle({ cookies, params }) {
        const before = await current(cookies[sessionName]);
        if (!before) return ended();
        if (String(before.characterId) !== params?.["characterId"]) {
          return failure(403, "forbidden", "Character is not selected");
        }
        try {
          const token = await tokens.refresh(before, before.characterId);
          if (!(await stillCurrent(before))) return stale();
          if (!token) return unavailable();
          const result = await location.execute(token);
          if (!(await stillCurrent(before))) return stale();
          if (result.status === "scopeMissing")
            return failure(403, "forbidden", "Location scope is missing");
          return { status: 200, body: { systemId: result.systemId }, noStore: true };
        } catch {
          return unavailable();
        }
      },
    },
  ];
  const app = createHttpHandler(routes, { webOrigin: new URL(webUrl).origin });
  if (experimentalLatestSnapshot !== undefined) {
    mountLatestKillmailFile(app, experimentalLatestSnapshot, auth, secureCookies);
  }
  return app;
}

/** Returns an unbound Node HTTP server. Only an explicit caller may listen; no upgrades. */
export function createLocalAccountHost(container: Container, options: LocalAccountCoreOptions) {
  return createNodeHttpServer(createLocalAccountCore(container, options), "127.0.0.1");
}

/** The fixture's character path is a guard, never a settings owner. Take the owner only from
 * the server's live binding. Missing rows are deliberately not backfilled on read or save. */
function localAccountSettings(
  store: SqliteSettingsRepository,
  current: (secret: string | undefined) => Promise<LocalAccountSelection | null>,
): ApiControllers["settings"] {
  const missing = () => apiError("unavailable", "Account settings have not been initialized");
  return {
    async get(cookies) {
      const selected = await current(cookies.session);
      if (!selected) {
        return {
          body: apiError("unauthorized", "Login required"),
          clearSession: cookies.session !== undefined,
        };
      }
      const saved = await store.get(localAccountSettingsOwner(selected.accountId));
      return { body: saved ? settingsDto(saved) : missing(), clearSession: false };
    },
    async update(cookies, body) {
      const selected = await current(cookies.session);
      if (!selected) {
        return {
          body: apiError("unauthorized", "Login required"),
          clearSession: cookies.session !== undefined,
        };
      }
      const parsed = parseSettingsUpdateBody(body);
      if (isApiErrorResponse(parsed)) return { body: parsed, clearSession: false };
      try {
        const saved = createSettings({
          ...parsed,
          ownerId: localAccountSettingsOwner(selected.accountId),
        });
        return {
          body: store.updateAccount(selected.accountId, saved) ? settingsDto(saved) : missing(),
          clearSession: false,
        };
      } catch (error) {
        if (error instanceof InvalidSettingsError) {
          return { body: apiError("badRequest", error.message), clearSession: false };
        }
        throw error;
      }
    },
  };
}

function parseSelection(body: unknown): { characterId: number; generation: number } | null {
  if (
    typeof body !== "object" ||
    body === null ||
    Object.keys(body).length !== 2 ||
    !("characterId" in body) ||
    !("generation" in body) ||
    typeof body.characterId !== "number" ||
    !Number.isSafeInteger(body.characterId) ||
    body.characterId <= 0 ||
    typeof body.generation !== "number" ||
    !Number.isSafeInteger(body.generation) ||
    body.generation < 0
  )
    return null;
  return { characterId: body.characterId, generation: body.generation };
}

function failure(
  status: 400 | 401 | 403 | 503,
  code: Parameters<typeof apiError>[0],
  message: string,
): ApiReply {
  return { status, body: apiError(code, message), noStore: true };
}

function ended() {
  return failure(401, "unauthorized", "Login required");
}
function unavailable() {
  return failure(503, "unavailable", "Location is temporarily unavailable");
}
function stale(): ApiReply {
  return {
    status: 409,
    body: { error: { code: "selectionChanged", message: "Character selection changed" } },
    noStore: true,
  };
}
