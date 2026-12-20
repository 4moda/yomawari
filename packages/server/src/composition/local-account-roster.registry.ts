import { EVE_SSO_TOKEN, type EveSso } from "../application/identity/eve-sso.port";
import type { AccountSessionReader } from "../application/identity/add-character-intent.port";
import { AddCharacterUseCase } from "../application/identity/add-character.usecase";
import { SESSION_USECASE_TOKEN } from "../application/identity/session.usecase";
import { REFRESH_TOKEN_PROTECTOR_TOKEN } from "../application/identity/refresh-token-protector.port";
import type { Container } from "../di/container";
import { SqliteAccountAuthRepository } from "../infrastructure/identity/account/sqlite-account-auth.repository";
import { SqliteAccountRepository } from "../infrastructure/identity/account/sqlite-account.repository";
import { SQLITE_DATABASE_TOKEN } from "../infrastructure/identity/sqlite-database.loader";
import {
  ADD_CHARACTER_STATE_PREFIX,
  type LocalAccountRoster,
} from "../presentation/identity/local-account-roster.controller";

/** Deliberate local fixture opt-in. Neither the normal local entrypoint nor AWS enables this. */
export function createLocalAccountRoster(container: Container, webUrl: string): LocalAccountRoster {
  const sso = container.resolve(EVE_SSO_TOKEN);
  if (sso === null) throw new Error("Local account roster needs SSO.");
  const db = container.resolve(SQLITE_DATABASE_TOKEN);
  const storage = new SqliteAccountAuthRepository(
    db,
    container.resolve(REFRESH_TOKEN_PROTECTOR_TOKEN),
  );
  const accounts = new SqliteAccountRepository(db);
  const sessions = container.resolve(SESSION_USECASE_TOKEN);

  const usecase = localAddCharacter(
    sso,
    {
      async accountOf(id) {
        const session = await sessions.currentById(id);
        return session ? storage.verifiedAccountOf(session) : null;
      },
    },
    storage,
    accounts,
  );

  return {
    async hasBinding(session) {
      return (await storage.verifiedAccountOf(session)) !== null;
    },
    redirectAfterAdd(success) {
      const url = new URL("/", webUrl);
      if (!success) url.searchParams.set("addCharacter", "failed");
      return url.href;
    },
    bindVerifiedSession: (session, ownerHash) => storage.bindVerifiedSession(session, ownerHash),
    revoke: (id) => storage.revoke(id),
    async start(secret) {
      const session = await sessions.current(secret);
      return session ? usecase.start(session.id) : { kind: "sessionEnded" };
    },
    async finish(secret, input) {
      const session = await sessions.current(secret);
      return session ? usecase.finish(session.id, input) : "sessionEnded";
    },
    async roster(secret) {
      const session = await sessions.current(secret);
      if (session === null) return null;
      const accountId = await storage.verifiedAccountOf(session);
      if (accountId === null) return null;
      const account = await accounts.get(accountId);
      if (account === null || !account.characterIds.includes(session.characterId)) return null;
      return {
        activeCharacterId: session.characterId,
        characters: await Promise.all(
          account.characterIds.map(async (characterId) => ({
            characterId,
            characterName:
              characterId === session.characterId
                ? session.characterName
                : await storage.memberName(accountId, characterId),
          })),
        ),
      };
    },
  };
}

/** Keep the tagged callback namespace identical in both opt-in fixtures. */
export function localAddCharacter(
  sso: EveSso,
  sessions: AccountSessionReader,
  storage: SqliteAccountAuthRepository,
  accounts: SqliteAccountRepository,
): AddCharacterUseCase {
  return new AddCharacterUseCase(
    {
      startLogin() {
        const attempt = sso.startLogin();
        const state = ADD_CHARACTER_STATE_PREFIX + attempt.state;
        const url = new URL(attempt.url);
        url.searchParams.set("state", state);
        return { ...attempt, state, url: url.href };
      },
      exchangeCode: (code, verifier) => sso.exchangeCode(code, verifier),
    },
    sessions,
    storage,
    accounts,
    storage,
  );
}
