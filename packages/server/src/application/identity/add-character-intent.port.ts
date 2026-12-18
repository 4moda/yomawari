import type { AccountId } from "@yomawari/shared/domain/identity/account.entity";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type { SsoLogin } from "./eve-sso.port";

export interface AccountSessionBinding {
  readonly accountId: AccountId;
  readonly sessionId: SessionId;
}

export interface AddCharacterIntent extends AccountSessionBinding {
  readonly state: string;
  readonly codeVerifier: string;
  readonly expiresAtMs: number;
}

export interface AddCharacterIntentStore {
  /** Insert with a unique state; never overwrite an existing intent. */
  insert(intent: AddCharacterIntent): Promise<boolean>;
  /** Atomically delete and return only an unexpired intent matching the state and binding. */
  consume(
    state: string,
    binding: AccountSessionBinding,
    nowMs: number,
  ): Promise<AddCharacterIntent | null>;
}

export interface AccountSessionReader {
  /** Reads the account bound to this authenticated and still-current session, not client data. */
  accountOf(sessionId: SessionId): Promise<AccountId | null>;
}

export type AddCharacterCommitResult =
  "linked" | "alreadyLinked" | "characterClaimed" | "sessionEnded";

/** Future persistence boundary. It must atomically check the live session and exclusive
 * ownership while committing the verified membership and grant. The use case's prior reads
 * cannot enforce that guarantee. No production implementation is installed by this slice.
 */
export interface AddCharacterCommitter {
  commit(binding: AccountSessionBinding, verified: SsoLogin): Promise<AddCharacterCommitResult>;
}
