import {
  toSessionId,
  startSession,
  type SessionId,
  type SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";
import { AccountGrantTokenUseCase } from "../application/identity/account-grant-token.usecase";
import { ADD_CHARACTER_INTENT_LIFETIME_MS } from "../application/identity/add-character.usecase";
import { ESI_TOKEN_USECASE_TOKEN } from "../application/identity/esi-token.usecase";
import { EVE_SSO_TOKEN } from "../application/identity/eve-sso.port";
import { REFRESH_TOKEN_PROTECTOR_TOKEN } from "../application/identity/refresh-token-protector.port";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { SESSION_SECRETS_TOKEN } from "../application/identity/session-secrets.port";
import { SESSION_USECASE_TOKEN } from "../application/identity/session.usecase";
import type { Container } from "../di/container";
import {
  SqliteAccountAuthRepository,
  type LocalAccountSelection,
} from "../infrastructure/identity/account/sqlite-account-auth.repository";
import { SqliteAccountGrantRepository } from "../infrastructure/identity/account/sqlite-account-grant.repository";
import { SqliteAccountRepository } from "../infrastructure/identity/account/sqlite-account.repository";
import { SqliteSessionRepository } from "../infrastructure/identity/session/sqlite-session.repository";
import {
  localAccountSettingsOwner,
  SqliteSettingsRepository,
} from "../infrastructure/identity/settings/sqlite-settings.repository";
import { SQLITE_DATABASE_TOKEN } from "../infrastructure/identity/sqlite-database.loader";
import {
  AUTH_CONTROLLER_TOKEN,
  type AuthController,
} from "../presentation/identity/auth.controller";
import {
  ADD_CHARACTER_STATE_PREFIX,
  type LocalAccountRoster,
} from "../presentation/identity/local-account-roster.controller";
import { SETTINGS_CONTROLLER_TOKEN } from "../presentation/identity/settings.controller";
import { localAddCharacter } from "./local-account-roster.registry";
import { localAccountSettings } from "./local-account-settings.registry";

const SETUP_PREFIX = ADD_CHARACTER_STATE_PREFIX + "setup.";
const MAX_SETUP_ATTEMPTS = 32;

interface SetupAttempt {
  readonly state: string;
  readonly verifier: string;
  readonly expiresAtMs: number;
  readonly legacy: SessionMetadata;
}

function sessionMetadata(selected: LocalAccountSelection): SessionMetadata {
  return {
    id: selected.sessionId,
    characterId: selected.characterId,
    characterName: selected.characterName,
    scopes: selected.scopes,
    createdAt: new Date(selected.createdAtMs),
    expiresAt: new Date(selected.expiresAtMs),
  };
}

/** The ordinary host keeps all its HTTP and WS routes, choosing identity once at their shared boundary. */
export function createOrdinaryLocalAccount(
  container: Container,
  webUrl: string,
  invalidate: (id: SessionId) => void,
) {
  const sso = container.resolve(EVE_SSO_TOKEN);
  const legacyRows = container.resolve(SESSION_REPOSITORY_TOKEN);
  if (sso === null || !(legacyRows instanceof SqliteSessionRepository)) {
    throw new Error("Local account setup needs configured EVE SSO and local SQLite.");
  }
  const db = container.resolve(SQLITE_DATABASE_TOKEN);
  const protector = container.resolve(REFRESH_TOKEN_PROTECTOR_TOKEN);
  const secrets = container.resolve(SESSION_SECRETS_TOKEN);
  const legacySessions = container.resolve(SESSION_USECASE_TOKEN);
  const legacyTokens = container.resolve(ESI_TOKEN_USECASE_TOKEN);
  const legacy = container.resolve(AUTH_CONTROLLER_TOKEN);
  const legacySettings = container.resolve(SETTINGS_CONTROLLER_TOKEN);
  const accountSettings = new SqliteSettingsRepository(db);
  const store = new SqliteAccountAuthRepository(db, protector);
  store.enableSelection();
  const accounts = new SqliteAccountRepository(db);
  const grants = new SqliteAccountGrantRepository(db, protector);
  const accountSession = {
    accountOf: async (id: SessionId) => (await store.selection(id))?.accountId ?? null,
  };
  const tokens = new AccountGrantTokenUseCase(accountSession, grants, sso, Date.now, true);
  const add = localAddCharacter(sso, accountSession, store, accounts);
  const attempts = new Map<SessionId, SetupAttempt>();

  const current = (secret: string | null | undefined) =>
    secret ? store.selection(secrets.idOf(secret)) : Promise.resolve(null);
  const byId = async (id: SessionId): Promise<SessionMetadata | null> => {
    const selected = await store.selection(id);
    return selected ? sessionMetadata(selected) : legacySessions.currentById(id);
  };
  const finishReplacing = (id: SessionId) => {
    attempts.delete(id);
    legacyTokens.evict(id);
    invalidate(id);
  };

  const roster: LocalAccountRoster = {
    redirectAfterAdd(success) {
      const url = new URL("/", webUrl);
      if (!success) url.searchParams.set("addCharacter", "failed");
      return url.href;
    },
    async hasBinding(session) {
      return (await store.selection(session.id)) !== null;
    },
    bindVerifiedSession: () => Promise.reject(new Error("Use canonical local account login.")),
    async revoke(id) {
      await store.revokeSelection(id);
      finishReplacing(id);
    },
    async saveBoundSession(session, ownerHash, previousId) {
      const accountId = await accounts.accountOf(session.characterId);
      if (accountId === null) return false;
      if (!(await accountSettings.get(localAccountSettingsOwner(accountId)))) {
        throw new Error("Account settings have not been initialized.");
      }
      const previous = previousId ? await legacySessions.currentById(previousId) : null;
      await store.seedSelection(session, ownerHash, previousId, undefined, () => {
        if (previous) legacyRows.retireForAccountSetup(previous);
      });
      if (previousId) finishReplacing(previousId);
      return true;
    },
    async start(secret, purpose) {
      const selected = await current(secret);
      if (purpose === "add")
        return selected ? add.start(selected.sessionId) : { kind: "sessionEnded" };
      if (selected) return { kind: "sessionEnded" };
      const old = await legacySessions.current(secret);
      if (!old) return { kind: "sessionEnded" };
      const now = Date.now();
      for (const [id, attempt] of attempts) if (attempt.expiresAtMs <= now) attempts.delete(id);
      if (!attempts.has(old.id) && attempts.size >= MAX_SETUP_ATTEMPTS)
        return { kind: "unavailable" };
      const { url, state, codeVerifier } = sso.startLogin();
      const tagged = SETUP_PREFIX + state;
      const redirect = new URL(url);
      redirect.searchParams.set("state", tagged);
      attempts.set(old.id, {
        state: tagged,
        verifier: codeVerifier,
        expiresAtMs: now + ADD_CHARACTER_INTENT_LIFETIME_MS,
        legacy: old,
      });
      return { kind: "redirect", url: redirect.href };
    },
    async finish(secret, input) {
      if (!input.state?.startsWith(SETUP_PREFIX)) {
        const selected = await current(secret);
        return selected ? add.finish(selected.sessionId, input) : "sessionEnded";
      }
      if (!secret || !input.code) return "invalidCallback";
      const oldId = secrets.idOf(secret);
      const pending = attempts.get(oldId);
      if (!pending || pending.state !== input.state || pending.expiresAtMs <= Date.now())
        return "invalidIntent";
      attempts.delete(oldId);
      try {
        const verified = await sso.exchangeCode(input.code, pending.verifier);
        if (verified.characterId !== pending.legacy.characterId) return "invalidCallback";
        const claimed = await accounts.accountOf(verified.characterId);
        if (claimed && !(await accountSettings.get(localAccountSettingsOwner(claimed)))) {
          return "unavailable";
        }
        const nextSecret = secrets.newSecret();
        const session = startSession({
          ...verified,
          id: secrets.idOf(nextSecret),
          createdAt: new Date(),
        });
        await store.seedSelection(
          session,
          verified.characterOwnerHash,
          null,
          (accountId, first) => {
            if (!accountSettings.initializeAccount(accountId, first))
              throw new Error("Unable to set up account settings.");
            return undefined;
          },
          () => {
            if (
              pending.expiresAtMs <= Date.now() ||
              !legacyRows.retireForAccountSetup(pending.legacy)
            ) {
              throw new Error("Account setup session ended.");
            }
          },
        );
        finishReplacing(oldId);
        return {
          session: {
            secret: nextSecret,
            maxAgeSeconds: Math.floor((session.expiresAt.getTime() - Date.now()) / 1000),
          },
        };
      } catch {
        return "unavailable";
      }
    },
    async roster(secret) {
      const selected = await current(secret);
      if (!selected) {
        const old = await legacySessions.current(secret);
        return old
          ? {
              activeCharacterId: old.characterId,
              characters: [{ characterId: old.characterId, characterName: old.characterName }],
            }
          : null;
      }
      const owner = await accounts.get(selected.accountId);
      if (!owner || !owner.characterIds.includes(selected.characterId)) return null;
      const characters = await Promise.all(
        owner.characterIds.map(async (characterId) => ({
          characterId,
          characterName: await store.memberName(selected.accountId, characterId),
        })),
      );
      return (await store.isSelectionCurrent(selected))
        ? { activeCharacterId: selected.characterId, characters }
        : null;
    },
  };

  const auth: Pick<
    AuthController,
    "startLogin" | "callback" | "me" | "logout" | "authenticate" | "esiToken"
  > = {
    startLogin: () => legacy.startLogin(),
    callback: (query, cookies) => legacy.callback(query, cookies, roster),
    async me(cookies, issueStream) {
      const selected = await current(cookies.session);
      if (!selected) {
        const original = await legacy.me(cookies, issueStream);
        return original.body.session
          ? { ...original, body: { ...original.body, accountSetupAvailable: true } }
          : original;
      }
      const session = sessionMetadata(selected);
      return {
        body: {
          loginAvailable: true,
          rosterAvailable: true,
          ...(issueStream ? { eventStream: await issueStream(session) } : {}),
          session: {
            characterId: session.characterId,
            characterName: session.characterName,
            scopes: session.scopes,
            createdAt: session.createdAt.toISOString(),
            expiresAt: session.expiresAt.toISOString(),
          },
        },
        clearSession: false,
      };
    },
    async authenticate(cookies) {
      const selected = await current(cookies.session);
      return selected
        ? { characterId: selected.characterId, clearSession: false }
        : legacy.authenticate(cookies);
    },
    async esiToken(cookies) {
      const selected = await current(cookies.session);
      if (!selected) {
        const old = await legacySessions.current(cookies.session ?? null);
        // A previous single-character browser must not refresh the same pilot's grant once linked.
        if (old && (await accounts.accountOf(old.characterId)) !== null) {
          return { token: null, clearSession: false, refreshFailed: true };
        }
        const result = await legacy.esiToken(cookies);
        if (!old || result.token === null) return result;
        const isEsiAuthorizationCurrent = () => store.isUnclaimedLegacySession(old);
        // Setup or logout may have ended the legacy pilot's access while the refresh finished.
        if (!(await isEsiAuthorizationCurrent())) {
          return { token: null, clearSession: false, refreshFailed: true };
        }
        return { ...result, isEsiAuthorizationCurrent };
      }
      try {
        const isEsiAuthorizationCurrent = () => store.isSelectionCurrent(selected);
        const token = await tokens.refresh(selected, selected.characterId);
        if (!(await isEsiAuthorizationCurrent())) return { token: null, clearSession: true };
        return token
          ? { token, clearSession: false, isEsiAuthorizationCurrent }
          : { token: null, clearSession: false, refreshFailed: true };
      } catch {
        return { token: null, clearSession: false, refreshFailed: true };
      }
    },
    async logout(cookies, onEnd) {
      const id = cookies.session ? secrets.idOf(cookies.session) : null;
      if (id === null) return;
      attempts.delete(id);
      // In this mode, even a legacy browser may race another browser registering this pilot.
      // End only this browser; do not send CCP a revoke that could affect its shared grant.
      await store.revokeSelection(id);
      await legacyRows.delete(id);
      legacyTokens.evict(id);
      onEnd?.(id);
    },
  };

  const linkedSettings = localAccountSettings(accountSettings, current);
  const settings: ReturnType<typeof localAccountSettings> = {
    async get(cookies) {
      return (await current(cookies.session))
        ? linkedSettings.get(cookies)
        : legacySettings.get(cookies);
    },
    async update(cookies, body) {
      return (await current(cookies.session))
        ? linkedSettings.update(cookies, body)
        : legacySettings.update(cookies, body);
    },
  };
  return { auth, settings, roster, currentById: (id: string) => byId(toSessionId(id)) };
}
