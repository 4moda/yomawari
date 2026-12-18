import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { toAccountId, type AccountId } from "@yomawari/shared/domain/identity/account.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type {
  AccountSessionBinding,
  AccountSessionReader,
  AddCharacterCommitResult,
  AddCharacterCommitter,
  AddCharacterIntent,
  AddCharacterIntentStore,
} from "../../../application/identity/add-character-intent.port";
import type { SsoLogin } from "../../../application/identity/eve-sso.port";
import type { RefreshTokenProtector } from "../../../application/identity/refresh-token-protector.port";
import { SqliteAccountRepository } from "./sqlite-account.repository";

const FAILED = "Unable to read or store local account authorization.";
const expiry = z.number().int();
const text = z.string().min(1);

/** The PKCE verifier stays local until consumed or pruned. Refresh-token protection is supplied
 * explicitly, as for legacy local sessions; this adapter never silently falls back.
 */
export class SqliteAccountAuthRepository
  implements AccountSessionReader, AddCharacterIntentStore, AddCharacterCommitter
{
  private readonly accounts: SqliteAccountRepository;

  constructor(
    private readonly db: DatabaseSync,
    private readonly protector: Pick<RefreshTokenProtector, "protect">,
    private readonly nowMs: () => number = Date.now,
  ) {
    this.accounts = new SqliteAccountRepository(db);
    db.exec(`CREATE TABLE IF NOT EXISTS account_sessions (
      session_id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL REFERENCES accounts (id),
      expires_at_ms INTEGER NOT NULL,
      UNIQUE (session_id, account_id)
    );
    CREATE TABLE IF NOT EXISTS account_add_character_intents (
      state TEXT PRIMARY KEY NOT NULL,
      session_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      FOREIGN KEY (session_id, account_id)
        REFERENCES account_sessions (session_id, account_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS account_character_grants (
      character_id INTEGER PRIMARY KEY REFERENCES account_character_claims (character_id),
      character_name TEXT NOT NULL,
      scopes_json TEXT NOT NULL,
      protected_refresh_token TEXT
    );`);
  }

  /** Persist a fresh server-issued session binding; never overwrite a session ID. */
  register(binding: AccountSessionBinding, expiresAtMs: number): Promise<boolean> {
    return local(() => {
      const end = expiry.parse(expiresAtMs);
      if (end <= this.nowMs()) return false;
      const result = this.db
        .prepare(
          `INSERT INTO account_sessions
        (session_id, account_id, expires_at_ms)
        SELECT ?, id, ? FROM accounts WHERE id = ?
        ON CONFLICT(session_id) DO NOTHING`,
        )
        .run(binding.sessionId, end, binding.accountId);
      return result.changes === 1;
    });
  }

  revoke(sessionId: SessionId): Promise<void> {
    return local(() => {
      this.db.prepare("DELETE FROM account_sessions WHERE session_id = ?").run(sessionId);
    });
  }

  accountOf(sessionId: SessionId): Promise<AccountId | null> {
    return local(() => this.currentAccount(sessionId, this.nowMs()));
  }

  /** Read only the display name of a member's stored grant, not its credentials. */
  memberName(accountId: AccountId, characterId: CharacterId): Promise<string | null> {
    return local(() => {
      const row = this.db
        .prepare(
          `SELECT g.character_name FROM account_character_grants g
        JOIN account_character_claims c ON c.character_id = g.character_id
        WHERE c.account_id = ? AND c.character_id = ?`,
        )
        .get(accountId, characterId);
      return row ? text.parse(row.character_name) : null;
    });
  }

  insert(intent: AddCharacterIntent): Promise<boolean> {
    return local(() => {
      const now = this.nowMs();
      const end = expiry.parse(intent.expiresAtMs);
      if (end <= now) return false;
      // Opportunistic cleanup is not part of the validity check.
      this.db
        .prepare("DELETE FROM account_add_character_intents WHERE expires_at_ms <= ?")
        .run(now);
      const result = this.db
        .prepare(
          `INSERT INTO account_add_character_intents
        (state, session_id, account_id, code_verifier, expires_at_ms)
        SELECT ?, session_id, account_id, ?, ? FROM account_sessions
          WHERE session_id = ? AND account_id = ? AND expires_at_ms > ?
        ON CONFLICT(state) DO NOTHING`,
        )
        .run(
          text.parse(intent.state),
          text.parse(intent.codeVerifier),
          end,
          intent.sessionId,
          intent.accountId,
          now,
        );
      return result.changes === 1;
    });
  }

  consume(
    state: string,
    binding: AccountSessionBinding,
    nowMs: number,
  ): Promise<AddCharacterIntent | null> {
    return local(() => {
      const now = Math.max(nowMs, this.nowMs());
      const row = this.db
        .prepare(
          `DELETE FROM account_add_character_intents
        WHERE state = ? AND session_id = ? AND account_id = ? AND expires_at_ms > ?
        AND EXISTS (SELECT 1 FROM account_sessions
          WHERE session_id = ? AND account_id = ? AND expires_at_ms > ?)
        RETURNING code_verifier, expires_at_ms`,
        )
        .get(
          state,
          binding.sessionId,
          binding.accountId,
          now,
          binding.sessionId,
          binding.accountId,
          now,
        );
      if (!row) return null;
      return {
        ...binding,
        state,
        codeVerifier: text.parse(row.code_verifier),
        expiresAtMs: expiry.parse(row.expires_at_ms),
      };
    });
  }

  async commit(
    binding: AccountSessionBinding,
    verified: SsoLogin,
  ): Promise<AddCharacterCommitResult> {
    try {
      const characterName = text.parse(verified.characterName.trim());
      const scopes = z.array(text.regex(/^\S+$/)).parse(verified.scopes);
      if (new Set(scopes).size !== scopes.length) throw new Error(FAILED);
      // Async protection runs before SQLite's write lock; session and ownership checks are inside.
      const stored =
        verified.refreshToken === null
          ? null
          : text.parse(await this.protector.protect(text.parse(verified.refreshToken)));
      const result = this.accounts.linkWithinTransaction(
        binding.accountId,
        verified.characterId,
        () =>
          this.currentAccount(binding.sessionId, this.nowMs()) === binding.accountId
            ? null
            : ("sessionEnded" as const),
        () => {
          this.db
            .prepare(
              `INSERT INTO account_character_grants
            (character_id, character_name, scopes_json, protected_refresh_token) VALUES (?, ?, ?, ?)`,
            )
            .run(verified.characterId, characterName, JSON.stringify(scopes), stored);
          return undefined;
        },
      );
      return result === "accountMissing" ? "sessionEnded" : result;
    } catch {
      throw new Error(FAILED);
    }
  }

  private currentAccount(sessionId: SessionId, nowMs: number): AccountId | null {
    const row = this.db
      .prepare("SELECT account_id FROM account_sessions WHERE session_id = ? AND expires_at_ms > ?")
      .get(sessionId, nowMs);
    return row ? toAccountId(text.parse(row.account_id)) : null;
  }
}

function local<T>(operation: () => T): Promise<T> {
  return new Promise((resolve) => {
    try {
      resolve(operation());
    } catch {
      throw new Error(FAILED);
    }
  });
}
