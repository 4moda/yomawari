import {
  createAccount,
  type Account,
  type AccountId,
} from "@yomawari/shared/domain/identity/account.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  AccountCreateResult,
  AccountLinkResult,
  AccountRepository,
} from "../../../application/identity/account-repository.port";

export class MemoryAccountRepository implements AccountRepository {
  private readonly accounts = new Map<AccountId, Account>();
  private readonly claims = new Map<CharacterId, AccountId>();

  get(id: AccountId): Promise<Account | null> {
    return Promise.resolve(this.accounts.get(id) ?? null);
  }

  accountOf(characterId: CharacterId): Promise<AccountId | null> {
    return Promise.resolve(this.claims.get(characterId) ?? null);
  }

  create(id: AccountId, characterId: CharacterId): Promise<AccountCreateResult> {
    const claimed = this.claims.get(characterId);
    if (claimed !== undefined)
      return Promise.resolve(claimed === id ? "alreadyLinked" : "characterClaimed");
    if (this.accounts.has(id)) return Promise.resolve("accountExists");
    this.accounts.set(id, createAccount(id, [characterId]));
    this.claims.set(characterId, id);
    return Promise.resolve("created");
  }

  link(id: AccountId, characterId: CharacterId): Promise<AccountLinkResult> {
    const account = this.accounts.get(id);
    if (account === undefined) return Promise.resolve("accountMissing");
    const claimed = this.claims.get(characterId);
    if (claimed !== undefined)
      return Promise.resolve(claimed === id ? "alreadyLinked" : "characterClaimed");
    this.accounts.set(id, createAccount(id, [...account.characterIds, characterId]));
    this.claims.set(characterId, id);
    return Promise.resolve("linked");
  }
}
