import type { Account, AccountId } from "@yomawari/shared/domain/identity/account.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

export type AccountLinkResult = "linked" | "alreadyLinked" | "characterClaimed" | "accountMissing";
export type AccountCreateResult =
  "created" | "alreadyLinked" | "characterClaimed" | "accountExists";

/** Stores only membership, not sessions, SSO grants or Settings. Callers must verify the
 * character via SSO and authorize the account before calling a write. The character index
 * and account roster change atomically; there is no implicit transfer.
 */
export interface AccountRepository {
  get(id: AccountId): Promise<Account | null>;
  accountOf(characterId: CharacterId): Promise<AccountId | null>;
  create(id: AccountId, initialCharacterId: CharacterId): Promise<AccountCreateResult>;
  link(id: AccountId, characterId: CharacterId): Promise<AccountLinkResult>;
}
