import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type { AccountRepository } from "./account-repository.port";
import type {
  AccountSessionReader,
  AddCharacterCommitResult,
  AddCharacterCommitter,
  AddCharacterIntentStore,
} from "./add-character-intent.port";
import type { EveSso } from "./eve-sso.port";

export const ADD_CHARACTER_INTENT_LIFETIME_MS = 5 * 60 * 1000;

export type StartAddCharacterResult =
  | { readonly kind: "redirect"; readonly url: string }
  | { readonly kind: "sessionEnded" | "unavailable" };

export type FinishAddCharacterResult =
  AddCharacterCommitResult | "invalidCallback" | "invalidIntent" | "exchangeFailed" | "unavailable";

/** Separate from login: it neither rotates the existing login cookie nor creates a session. */
export class AddCharacterUseCase {
  constructor(
    private readonly sso: Pick<EveSso, "startLogin" | "exchangeCode">,
    private readonly sessions: AccountSessionReader,
    private readonly intents: AddCharacterIntentStore,
    private readonly accounts: Pick<AccountRepository, "accountOf">,
    private readonly committer: AddCharacterCommitter,
    private readonly nowMs: () => number = Date.now,
  ) {}

  async start(sessionId: SessionId): Promise<StartAddCharacterResult> {
    try {
      const accountId = await this.sessions.accountOf(sessionId);
      if (accountId === null) return { kind: "sessionEnded" };
      const { url, state, codeVerifier } = this.sso.startLogin();
      if (state === "" || codeVerifier === "") return { kind: "unavailable" };

      const inserted = await this.intents.insert({
        sessionId,
        accountId,
        state,
        codeVerifier,
        expiresAtMs: this.nowMs() + ADD_CHARACTER_INTENT_LIFETIME_MS,
      });
      return inserted ? { kind: "redirect", url } : { kind: "unavailable" };
    } catch {
      return { kind: "unavailable" };
    }
  }

  async finish(
    sessionId: SessionId,
    input: { readonly state?: string; readonly code?: string },
  ): Promise<FinishAddCharacterResult> {
    const { state, code } = input;
    if (!state || !code) return "invalidCallback";
    try {
      const accountId = await this.sessions.accountOf(sessionId);
      if (accountId === null) return "sessionEnded";
      const binding = { accountId, sessionId };
      const intent = await this.intents.consume(state, binding, this.nowMs());
      if (!intent) return "invalidIntent";

      let verified: Awaited<ReturnType<EveSso["exchangeCode"]>>;
      try {
        verified = await this.sso.exchangeCode(code, intent.codeVerifier);
      } catch {
        return "exchangeFailed";
      }

      if ((await this.sessions.accountOf(sessionId)) !== accountId) return "sessionEnded";
      const owner = await this.accounts.accountOf(verified.characterId);
      if (owner !== null && owner !== accountId) return "characterClaimed";

      // Only the future committer can close the race after these early checks.
      return await this.committer.commit(binding, verified);
    } catch {
      return "unavailable";
    }
  }
}
