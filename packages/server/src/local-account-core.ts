import { AUTH_FAILED_QUERY, type AuthOnlineRosterLocationsResponse } from "@yomawari/shared/auth";
import { startSession } from "@yomawari/shared/domain/identity/session.entity";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { AUTO_ANSIBLEX_MEMBERS_MAX } from "@yomawari/shared/jump-bridges";
import type { KillmailFiles } from "./application/activity/killmail-files.port";
import { ANSIBLEX_SCOPES } from "./application/cartography/ansiblex-source.port";
import { JUMP_GRAPH_TOKEN } from "./application/cartography/star-map.port";
import { ESI_SCOPE_READ_ONLINE, type GameClient } from "./application/game-client/game-client.port";
import { ESI_SCOPE_READ_LOCATION } from "./application/location/location-source.port";
import { AccountGrantTokenUseCase } from "./application/identity/account-grant-token.usecase";
import type { EsiAccessToken } from "./application/identity/esi-token.usecase";
import { EVE_SSO_TOKEN } from "./application/identity/eve-sso.port";
import { redeemVerifiedLogin } from "./application/identity/login.usecase";
import { REFRESH_TOKEN_PROTECTOR_TOKEN } from "./application/identity/refresh-token-protector.port";
import { SESSION_SECRETS_TOKEN } from "./application/identity/session-secrets.port";
import { GET_PLAYER_LOCATION_USECASE_TOKEN } from "./application/location/get-player-location.usecase";
import type { AppAuth } from "./composition-root";
import { createLocalAnsiblexAutoSync } from "./composition/local-account-ansiblex-auto.registry";
import { createLocalAccountAnsiblex } from "./composition/local-account-ansiblex.registry";
import { localAddCharacter } from "./composition/local-account-roster.registry";
import { localAccountSettings } from "./composition/local-account-settings.registry";
import type { Container } from "./di/container";
import { createSessionRoutes, type ApiControllers } from "./handler/api.routes";
import { createHttpHandler } from "./handler/http.handler";
import { createLocalAccountRoutes } from "./handler/local-account.routes";
import { createNodeHttpServer, mountLatestKillmailFile } from "./handler/local-http.handler";
import {
  SqliteAccountAuthRepository,
  type LocalAccountSelection,
} from "./infrastructure/identity/account/sqlite-account-auth.repository";
import { SqliteAccountGrantRepository } from "./infrastructure/identity/account/sqlite-account-grant.repository";
import { SqliteAccountRepository } from "./infrastructure/identity/account/sqlite-account.repository";
import { SqliteSettingsRepository } from "./infrastructure/identity/settings/sqlite-settings.repository";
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
  const routes = createLocalAccountRoutes<LocalAccountSelection, EsiAccessToken>({
    sessionName,
    sessionRoutes: session.protect(session.routes),
    current,
    stillCurrent,
    isSameAccountSession: (before, after) =>
      after.sessionId === before.sessionId && after.accountId === before.accountId,
    selectCharacter: (selection, characterId, generation) =>
      store.select(selection.sessionId, toCharacterId(characterId), generation),
    location: {
      refreshToken: (before) => tokens.refresh(before, before.characterId),
      read: (token) => location.execute(token),
    },
    ...(ansiblex === null
      ? {}
      : {
          ansiblex: {
            get: (characterId) => ansiblex.get(characterId),
            refreshToken: (before) => tokens.refresh(before, before.characterId),
            sync: (before, token) => ansiblex.sync(before, token),
          },
        }),
    ...(triggerAutoAnsiblex === null || ansiblex === null
      ? {}
      : {
          autoAnsiblex: {
            trigger: triggerAutoAnsiblex,
            async status(sponsor) {
              const account = await accounts.get(sponsor.accountId);
              if (!account) return { kind: "ended" };
              if (account.characterIds.length > AUTO_ANSIBLEX_MEMBERS_MAX)
                return { kind: "unavailable" };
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
                return { kind: "ended" };
              return { kind: "ok", body: { characters } };
            },
          },
        }),
    ...(rosterOnline === undefined
      ? {}
      : {
          onlineRoster: {
            async read(before, accountStillLive) {
              const account = await accounts.get(before.accountId);
              if (!account || !account.characterIds.includes(before.characterId))
                return { kind: "ended" };
              if (account.characterIds.length > MAX_ONLINE_ROSTER) return { kind: "tooLarge" };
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
              if (!(await accountStillLive())) return { kind: "ended" };
              return {
                kind: "ok",
                body: {
                  observedAt,
                  markers: markers.filter((marker) => marker !== null),
                },
              };
            },
          },
        }),
  });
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
