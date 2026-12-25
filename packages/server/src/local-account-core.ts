import type { KillmailFiles } from "./application/activity/killmail-files.port";
import { ANSIBLEX_SCOPES } from "./application/cartography/ansiblex-source.port";
import { JUMP_GRAPH_SOURCE_TOKEN } from "./application/cartography/star-map.port";
import { ESI_SCOPE_READ_ONLINE, type GameClient } from "./application/game-client/game-client.port";
import { AccountGrantTokenUseCase } from "./application/identity/account-grant-token.usecase";
import type { EsiAccessToken } from "./application/identity/esi-token.usecase";
import { EVE_SSO_TOKEN } from "./application/identity/eve-sso.port";
import {
  createLocalAccountSession,
  type LocalAccountSelection,
} from "./application/identity/local-account-session.usecase";
import { REFRESH_TOKEN_PROTECTOR_TOKEN } from "./application/identity/refresh-token-protector.port";
import { SESSION_SECRETS_TOKEN } from "./application/identity/session-secrets.port";
import { GET_PLAYER_LOCATION_USECASE_TOKEN } from "./application/location/get-player-location.usecase";
import { ESI_SCOPE_READ_LOCATION } from "./application/location/location-source.port";
import type { AppAuth } from "./composition-root";
import { createLocalAnsiblexAutoSync } from "./composition/local-account-ansiblex-auto.registry";
import { createLocalAccountAnsiblex } from "./composition/local-account-ansiblex.registry";
import { localAddCharacter } from "./composition/local-account-roster.registry";
import { localAccountSettings } from "./composition/local-account-settings.registry";
import type { Container } from "./di/container";
import { createSessionRoutes } from "./handler/api.routes";
import { createHttpHandler, NoOriginRequirement } from "./handler/http.handler";
import { createLocalAccountRoutes } from "./handler/local-account.routes";
import { createNodeHttpServer, mountLatestKillmailFile } from "./handler/local-http.handler";
import { SqliteAccountAuthRepository } from "./infrastructure/identity/account/sqlite-account-auth.repository";
import { SqliteAccountGrantRepository } from "./infrastructure/identity/account/sqlite-account-grant.repository";
import { SqliteAccountRepository } from "./infrastructure/identity/account/sqlite-account.repository";
import { SqliteSettingsRepository } from "./infrastructure/identity/settings/sqlite-settings.repository";
import { SQLITE_DATABASE_TOKEN } from "./infrastructure/identity/sqlite-database.loader";
import {
  createLocalAccountAuthController,
  type LocalAccountAuthCapabilities,
} from "./presentation/identity/local-account-auth.controller";

const onlineLocationScopes = (scopes: readonly string[]) =>
  scopes.includes(ESI_SCOPE_READ_ONLINE) && scopes.includes(ESI_SCOPE_READ_LOCATION);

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
  const grants = new SqliteAccountGrantRepository(db, protector);
  const sessionReader = {
    accountOf: async (id: LocalAccountSelection["sessionId"]) =>
      (await store.selection(id))?.accountId ?? null,
  };
  const addCharacter = localAddCharacter(sso, sessionReader, store, accounts);
  const tokens = new AccountGrantTokenUseCase(sessionReader, grants, sso);
  const rosterOnline =
    experimentalStaticUniverseMap === true ? experimentalRosterOnline : undefined;
  const jumpGraphs = container.resolve(JUMP_GRAPH_SOURCE_TOKEN);

  const localSession = createLocalAccountSession({
    sso,
    secrets,
    store,
    accounts,
    grants,
    ...(settingsStore === null
      ? {}
      : {
          initializeAccount: (id, character) => {
            settingsStore.initializeAccount(id, character);
            return undefined;
          },
        }),
  });
  const capabilities: LocalAccountAuthCapabilities = {
    ...(settingsStore !== null ? { sharedSettingsAvailable: true as const } : {}),
    ...(experimentalStaticUniverseMap === true
      ? {
          staticUniverseMapAvailable: true as const,
          ...(rosterOnline !== undefined ? { onlineRosterLocationsAvailable: true as const } : {}),
          ...(rosterOnline !== undefined && settingsStore !== null && experimentalBrowserIntel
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
  };
  const { auth, roster } = createLocalAccountAuthController({
    webUrl,
    capabilities,
    session: localSession,
    addCharacter,
  });
  const session = createSessionRoutes(
    auth,
    settingsStore
      ? {
          handlers: localAccountSettings(settingsStore, (secret) => localSession.current(secret)),
          localAccount: true,
        }
      : null,
    { secureCookies, localRoster: roster },
  );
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
    sessionName: session.sessionName,
    sessionRoutes: session.protect(session.routes),
    current: (secret) => localSession.current(secret),
    stillCurrent: (before) => localSession.stillCurrent(before),
    isSameAccountSession: (before, after) => localSession.isSameAccountSession(before, after),
    selectCharacter: (selection, characterId, generation) =>
      localSession.selectCharacter(selection, characterId, generation),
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
            status: (sponsor) =>
              localSession.readAutoAnsiblexStatus(sponsor, {
                requiredScopes: ANSIBLEX_SCOPES,
                readEvidence: (characterId) => ansiblex.evidence(characterId),
              }),
          },
        }),
    ...(rosterOnline === undefined
      ? {}
      : {
          onlineRoster: {
            read: (before, accountStillLive) =>
              localSession.readOnlineRosterLocations(before, accountStillLive, {
                isOnline: (characterId, accessToken) =>
                  rosterOnline.isOnline(characterId, accessToken),
                readLocation: (token) => location.execute(token),
                refreshToken: (selection, characterId) => tokens.refresh(selection, characterId),
                hasRequiredScopes: onlineLocationScopes,
                hasMarkerSystem: async (systemId) => {
                  const graph = await jumpGraphs.load();
                  return graph.has(systemId) && graph.system(systemId).position2D !== null;
                },
                ...(ansiblex === null
                  ? {}
                  : { readEvidence: (characterId) => ansiblex.evidence(characterId) }),
              }),
          },
        }),
  });
  const app = createHttpHandler(routes, {
    webOrigin: new URL(webUrl).origin,
    originRequirement: new NoOriginRequirement(),
  });
  if (experimentalLatestSnapshot !== undefined) {
    mountLatestKillmailFile(app, experimentalLatestSnapshot, auth, secureCookies);
  }
  return app;
}

/** Returns an unbound Node HTTP server. Only an explicit caller may listen; no upgrades. */
export function createLocalAccountHost(container: Container, options: LocalAccountCoreOptions) {
  return createNodeHttpServer(createLocalAccountCore(container, options), "127.0.0.1");
}
