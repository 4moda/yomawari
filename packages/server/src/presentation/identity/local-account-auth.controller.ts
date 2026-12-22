import { AUTH_FAILED_QUERY, type AuthMeResponse } from "@yomawari/shared/auth";
import type { AddCharacterUseCase } from "../../application/identity/add-character.usecase";
import type { LocalAccountSessionUseCase } from "../../application/identity/local-account-session.usecase";
import {
  pendingLogin,
  type AuthCookieValues,
  type AuthSessionResult,
  type CallbackResult,
  type LoginStart,
} from "./auth.controller";
import type { LocalAccountRoster } from "./local-account-roster.controller";

export interface LocalAccountAuthCapabilities {
  readonly sharedSettingsAvailable?: true;
  readonly staticUniverseMapAvailable?: true;
  readonly onlineRosterLocationsAvailable?: true;
  readonly browserIntelAvailable?: true;
  readonly latestSnapshotAvailable?: true;
  readonly characterAnsiblexAvailable?: true;
  readonly autoAnsiblexAvailable?: true;
}

export interface LocalAccountAuthControllerDeps {
  readonly webUrl: string;
  readonly capabilities: LocalAccountAuthCapabilities;
  readonly session: Pick<
    LocalAccountSessionUseCase,
    | "startLogin"
    | "completeLogin"
    | "current"
    | "revokeSession"
    | "revokeById"
    | "hasBinding"
    | "readRoster"
  >;
  readonly addCharacter: Pick<AddCharacterUseCase, "start" | "finish">;
}

export interface LocalAccountAuthController {
  startLogin(): LoginStart;
  callback(
    query: Readonly<Record<string, string>>,
    cookies: AuthCookieValues,
  ): Promise<CallbackResult>;
  me(cookies: AuthCookieValues): Promise<{ body: AuthMeResponse; clearSession: boolean }>;
  logout(cookies: AuthCookieValues): Promise<void>;
  authenticate(cookies: AuthCookieValues): Promise<AuthSessionResult>;
}

/**
 * Presentation adapter for the isolated local multi-character session core.
 * Knows nothing about HTTP, Hono, SQLite, or DI; turns session outcomes into auth/roster replies.
 */
export function createLocalAccountAuthController({
  webUrl,
  capabilities,
  session,
  addCharacter,
}: LocalAccountAuthControllerDeps): {
  readonly auth: LocalAccountAuthController;
  readonly roster: LocalAccountRoster;
} {
  const rootUrl = () => new URL("/", webUrl);
  const activeFlags = {
    ...(capabilities.sharedSettingsAvailable ? { sharedSettingsAvailable: true as const } : {}),
    ...(capabilities.staticUniverseMapAvailable
      ? { staticUniverseMapAvailable: true as const }
      : {}),
    ...(capabilities.onlineRosterLocationsAvailable
      ? { onlineRosterLocationsAvailable: true as const }
      : {}),
    ...(capabilities.browserIntelAvailable ? { browserIntelAvailable: true as const } : {}),
    ...(capabilities.latestSnapshotAvailable ? { latestSnapshotAvailable: true as const } : {}),
    ...(capabilities.characterAnsiblexAvailable
      ? { characterAnsiblexAvailable: true as const }
      : {}),
    ...(capabilities.autoAnsiblexAvailable ? { autoAnsiblexAvailable: true as const } : {}),
  };

  const roster: LocalAccountRoster = {
    redirectAfterAdd(success) {
      const url = rootUrl();
      if (!success) url.searchParams.set("addCharacter", "failed");
      return url.href;
    },
    hasBinding: (metadata) => session.hasBinding(metadata.id),
    bindVerifiedSession: () => Promise.reject(new Error("Legacy session binding disabled.")),
    revoke: (id) => session.revokeById(id),
    async start(secret) {
      const before = await session.current(secret);
      return before ? addCharacter.start(before.sessionId) : { kind: "sessionEnded" };
    },
    async finish(secret, input) {
      const before = await session.current(secret);
      return before ? addCharacter.finish(before.sessionId, input) : "sessionEnded";
    },
    roster: (secret) => session.readRoster(secret),
  };

  const auth: LocalAccountAuthController = {
    startLogin() {
      const attempt = session.startLogin();
      return { redirect: attempt.url, loginCookie: `${attempt.state}.${attempt.codeVerifier}` };
    },
    async callback(query, cookies) {
      const failure = rootUrl();
      failure.searchParams.set(AUTH_FAILED_QUERY.name, AUTH_FAILED_QUERY.value);
      try {
        const completed = await session.completeLogin({
          code: query["code"],
          state: query["state"],
          pending: pendingLogin(cookies.login),
          oldSessionSecret: cookies.session,
        });
        if (completed !== null) {
          return { redirect: rootUrl().href, session: completed };
        }
      } catch {
        console.warn("Local switch fixture login failed (event=account_session_seed_failed)");
      }
      return { redirect: failure.href, session: null };
    },
    async me(cookies) {
      const selected = await session.current(cookies.session);
      return {
        body: {
          loginAvailable: true,
          ...(selected
            ? {
                rosterAvailable: true as const,
                selectionGeneration: selected.generation,
                ...activeFlags,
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
    logout: (cookies) => session.revokeSession(cookies.session),
    async authenticate(cookies) {
      const selected = await session.current(cookies.session);
      return {
        characterId: selected?.characterId ?? null,
        clearSession: selected === null && cookies.session !== undefined,
      };
    },
  };

  return { auth, roster };
}
