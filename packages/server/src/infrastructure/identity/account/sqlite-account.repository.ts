import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  createAccount,
  toAccountId,
  type Account,
  type AccountId,
} from "@yomawari/shared/domain/identity/account.entity";
import {
  toCharacterId,
  type CharacterId,
} from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  AccountCreateResult,
  AccountLinkResult,
  AccountRepository,
} from "../../../application/identity/account-repository.port";

export class SqliteAccountRepository implements AccountRepository {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY NOT NULL);
      CREATE TABLE IF NOT EXISTS account_character_claims (
        character_id INTEGER PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts (id)
      );
      CREATE INDEX IF NOT EXISTS account_character_claims_by_account
        ON account_character_claims (account_id);`);
  }

  get(id: AccountId): Promise<Account | null> {
    return promised(() => {
      const rows = this.db
        .prepare(
          `SELECT c.character_id FROM accounts a
      LEFT JOIN account_character_claims c ON c.account_id = a.id WHERE a.id = ?`,
        )
        .all(id);
      if (rows.length === 0) return null;
      return createAccount(
        id,
        rows.map((row) => toCharacterId(z.number().parse(row.character_id))),
      );
    });
  }

  accountOf(characterId: CharacterId): Promise<AccountId | null> {
    return promised(() => {
      return this.claim(characterId);
    });
  }

  create(id: AccountId, characterId: CharacterId): Promise<AccountCreateResult> {
    return promised(() => {
      return this.transaction(() => {
        const claimed = this.claim(characterId);
        if (claimed !== null) return claimed === id ? "alreadyLinked" : "characterClaimed";
        if (this.exists(id)) return "accountExists";
        this.db.prepare("INSERT INTO accounts (id) VALUES (?)").run(id);
        this.insert(id, characterId);
        return "created";
      });
    });
  }

  link(id: AccountId, characterId: CharacterId): Promise<AccountLinkResult> {
    return promised(() => {
      return this.linkWithinTransaction<never>(
        id,
        characterId,
        () => null,
        () => undefined,
      );
    });
  }

  /** Runs a synchronous local guard and linked-only write on the same SQLite transaction.
   * Both callbacks must use this repository's owning database connection.
   */
  linkWithinTransaction<T extends string>(
    id: AccountId,
    characterId: CharacterId,
    authorizationFailure: () => T | null,
    persistNewMember: () => undefined,
  ): AccountLinkResult | T {
    return this.transaction(() => {
      const failure = authorizationFailure();
      if (failure !== null) return failure;
      if (!this.exists(id)) return "accountMissing";
      const claimed = this.claim(characterId);
      if (claimed !== null) return claimed === id ? "alreadyLinked" : "characterClaimed";
      this.insert(id, characterId);
      persistNewMember();
      return "linked";
    });
  }

  /** Resolve verified ownership or create it, in the transaction owning the browser/grant writes. */
  withVerifiedOwner<T>(
    freshId: AccountId,
    characterId: CharacterId,
    write: (id: AccountId, created: boolean) => T,
  ): T {
    return this.transaction(() => {
      const claimed = this.claim(characterId);
      if (claimed !== null) return write(claimed, false);
      this.db.prepare("INSERT INTO accounts (id) VALUES (?)").run(freshId);
      this.insert(freshId, characterId);
      return write(freshId, true);
    });
  }

  private exists(id: AccountId): boolean {
    return this.db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(id) !== undefined;
  }

  private claim(characterId: CharacterId): AccountId | null {
    const found = this.db
      .prepare("SELECT account_id FROM account_character_claims WHERE character_id = ?")
      .get(characterId);
    return found === undefined ? null : toAccountId(z.string().parse(found.account_id));
  }

  private insert(id: AccountId, characterId: CharacterId): void {
    this.db
      .prepare("INSERT INTO account_character_claims (character_id, account_id) VALUES (?, ?)")
      .run(characterId, id);
  }

  private transaction<T>(operation: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function promised<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}
