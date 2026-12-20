import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { toAccountId, type AccountId } from "@yomawari/shared/domain/identity/account.entity";
import {
  toCharacterId,
  type CharacterId,
} from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  Session,
  SessionId,
  SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";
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
import { ensureSqliteAccountGrantTable } from "./sqlite-account-grant.loader";
import { SqliteAccountRepository } from "./sqlite-account.repository";

const FAILED = "Unable to read or store local account authorization.";
const expiry = z.number().int();
const text = z.string().min(1);
const ownerProof = text.regex(/^\S+$/);

export interface LocalAccountSelection extends AccountSessionBinding {
  readonly characterId: CharacterId;
  readonly characterName: string;
  readonly scopes: readonly string[];
  readonly generation: number;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}

export type LocalSelectionResult = "selected" | "stale" | "unavailable" | "ended";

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
    );`);
    ensureSqliteAccountGrantTable(db);
  }

  /** Only the isolated switch composition initializes and uses this table. */
  enableSelection(): void {
    this.db.exec(`CREATE TABLE IF NOT EXISTS account_session_selections (
      session_id TEXT PRIMARY KEY NOT NULL REFERENCES account_sessions (session_id) ON DELETE CASCADE,
      character_id INTEGER NOT NULL,
      generation INTEGER NOT NULL CHECK (generation >= 0),
      created_at_ms INTEGER NOT NULL
    )`);
  }

  /** Fresh, verified fixture login only. Never read or persist a legacy Session row.
   * Fresh same-character logins replace the canonical credential in write order; overlapping
   * provider exchanges have no ordering policy in this pilot and need one before activation.
   */
  async seedSelection(
    session: Session,
    characterOwnerHash: string | undefined,
    oldId: SessionId | null,
    initializeNewAccount?: (accountId: AccountId, verifiedCharacter: CharacterId) => undefined,
    retireLegacySession?: () => void,
  ): Promise<void> {
    try {
      const ownerHash = ownerProof.parse(characterOwnerHash);
      if (session.refreshToken === null) throw new Error(FAILED);
      const stored = text.parse(await this.protector.protect(text.parse(session.refreshToken)));
      this.accounts.withVerifiedOwner(
        toAccountId(randomUUID()),
        session.characterId,
        ownerHash,
        (id, created) => {
          const end = session.expiresAt.getTime();
          if (end <= this.nowMs()) throw new Error(FAILED);
          retireLegacySession?.();
          if (created) initializeNewAccount?.(id, session.characterId);
          this.db
            .prepare(
              `INSERT INTO account_character_grants
          (character_id, character_name, scopes_json, protected_refresh_token, revision)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT(character_id) DO UPDATE SET
          character_name = excluded.character_name, scopes_json = excluded.scopes_json,
          protected_refresh_token = excluded.protected_refresh_token, revision = excluded.revision`,
            )
            .run(
              session.characterId,
              session.characterName,
              JSON.stringify(session.scopes),
              stored,
              randomUUID(),
            );
          this.insertBinding({ sessionId: session.id, accountId: id }, end);
          this.db
            .prepare(
              `INSERT INTO account_session_selections
          (session_id, character_id, generation, created_at_ms) VALUES (?, ?, 0, ?)`,
            )
            .run(session.id, session.characterId, session.createdAt.getTime());
          if (oldId !== null) this.deleteSelection(oldId);
        },
      );
    } catch {
      throw new Error(FAILED);
    }
  }

  revokeSelection(sessionId: SessionId): Promise<void> {
    return local(() => {
      this.deleteSelection(sessionId);
    });
  }

  private deleteSelection(sessionId: SessionId): void {
    this.db
      .prepare(
        `DELETE FROM account_sessions WHERE session_id = ?
      AND EXISTS (SELECT 1 FROM account_session_selections WHERE session_id = ?)`,
      )
      .run(sessionId, sessionId);
  }

  selection(sessionId: SessionId): Promise<LocalAccountSelection | null> {
    return local(() => this.currentSelection(sessionId));
  }

  isSelectionCurrent(expected: LocalAccountSelection): Promise<boolean> {
    return local(() => this.matchesSelection(expected));
  }

  /** Check an already-authenticated legacy browser's immutable ID and unclaimed actor together. */
  isUnclaimedLegacySession(expected: SessionMetadata): Promise<boolean> {
    return local(
      () =>
        this.db
          .prepare(
            `SELECT 1 FROM sessions WHERE id = ? AND expires_at > ?
            AND NOT EXISTS (SELECT 1 FROM account_character_claims WHERE character_id = ?)`,
          )
          .get(expected.id, this.nowMs(), expected.characterId) !== undefined,
    );
  }

  /** Fixture-only: the callback must be synchronous and use this same SQLite connection.
   * Keep upstream calls outside the transaction; a changed selection never reaches the writer. */
  writeWhileSelected(expected: LocalAccountSelection, write: () => undefined): boolean {
    return this.writeWithCurrentAuthorization(() => this.matchesSelection(expected), write);
  }

  isGrantAuthorized(
    sponsor: AccountSessionBinding,
    characterId: CharacterId,
    requiredScopes: readonly string[],
  ): Promise<boolean> {
    return local(() => this.matchesAuthorizedGrant(sponsor, characterId, requiredScopes));
  }

  /** No selected generation: the sponsor and target ownership/scopes must still be valid together. */
  writeWhileGrantAuthorized(
    sponsor: AccountSessionBinding,
    characterId: CharacterId,
    requiredScopes: readonly string[],
    write: () => undefined,
  ): boolean {
    return this.writeWithCurrentAuthorization(
      () => this.matchesAuthorizedGrant(sponsor, characterId, requiredScopes),
      write,
    );
  }

  private matchesAuthorizedGrant(
    sponsor: AccountSessionBinding,
    characterId: CharacterId,
    requiredScopes: readonly string[],
  ): boolean {
    if (this.currentAccount(sponsor.sessionId, this.nowMs()) !== sponsor.accountId) return false;
    const grant = this.db
      .prepare(
        `SELECT g.scopes_json FROM account_character_claims c
         JOIN account_character_grants g ON g.character_id = c.character_id
         WHERE c.account_id = ? AND c.character_id = ? AND c.eve_owner_hash IS NOT NULL
           AND g.protected_refresh_token IS NOT NULL`,
      )
      .get(sponsor.accountId, characterId);
    if (!grant) return false;
    const scopes = z.array(text).parse(JSON.parse(text.parse(grant.scopes_json)));
    return requiredScopes.every((scope) => scopes.includes(scope));
  }

  private writeWithCurrentAuthorization(
    matchesCurrent: () => boolean,
    write: () => undefined,
  ): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const matches = matchesCurrent();
      if (matches) write();
      this.db.exec("COMMIT");
      return matches;
    } catch {
      this.db.exec("ROLLBACK");
      throw new Error(FAILED);
    }
  }

  private matchesSelection(expected: LocalAccountSelection): boolean {
    const current = this.currentSelection(expected.sessionId);
    return (
      current?.accountId === expected.accountId &&
      current.characterId === expected.characterId &&
      current.generation === expected.generation
    );
  }

  select(
    sessionId: SessionId,
    characterId: CharacterId,
    generation: number,
  ): Promise<LocalSelectionResult> {
    return local(() => {
      const match = this.db
        .prepare(
          `UPDATE account_session_selections
        SET character_id = ?, generation = generation + (character_id <> ?)
        WHERE session_id = ? AND generation = ? AND generation < 9007199254740991
        AND EXISTS (SELECT 1 FROM account_sessions s
          JOIN account_character_claims c ON c.account_id = s.account_id AND c.character_id = ?
          JOIN account_character_grants g ON g.character_id = c.character_id
          WHERE s.session_id = ? AND s.expires_at_ms > ? AND c.eve_owner_hash IS NOT NULL
            AND g.protected_refresh_token IS NOT NULL)
        RETURNING generation`,
        )
        .get(characterId, characterId, sessionId, generation, characterId, sessionId, this.nowMs());
      if (match !== undefined) return "selected";
      const current = this.currentSelection(sessionId);
      return current === null
        ? "ended"
        : current.generation !== generation
          ? "stale"
          : "unavailable";
    });
  }

  private currentSelection(sessionId: SessionId): LocalAccountSelection | null {
    const row = this.db
      .prepare(
        `SELECT s.account_id, s.expires_at_ms, sel.created_at_ms,
      sel.character_id, sel.generation, g.character_name, g.scopes_json
      FROM account_sessions s JOIN account_session_selections sel ON sel.session_id = s.session_id
      JOIN account_character_claims c ON c.account_id = s.account_id AND c.character_id = sel.character_id
      JOIN account_character_grants g ON g.character_id = c.character_id
      WHERE s.session_id = ? AND s.expires_at_ms > ? AND c.eve_owner_hash IS NOT NULL
        AND g.protected_refresh_token IS NOT NULL`,
      )
      .get(sessionId, this.nowMs());
    if (!row) return null;
    return {
      accountId: toAccountId(text.parse(row.account_id)),
      sessionId,
      characterId: toCharacterId(expiry.parse(row.character_id)),
      characterName: text.parse(row.character_name),
      scopes: z.array(text).parse(JSON.parse(text.parse(row.scopes_json))),
      generation: expiry.parse(row.generation),
      createdAtMs: expiry.parse(row.created_at_ms),
      expiresAtMs: expiry.parse(row.expires_at_ms),
    };
  }

  /** Bind a freshly verified login for the roster-only local composition. */
  bindVerifiedSession(
    session: SessionMetadata,
    characterOwnerHash: string | undefined,
  ): Promise<void> {
    return local(() => {
      const ownerHash = ownerProof.parse(characterOwnerHash);
      const end = session.expiresAt.getTime();
      if (end <= this.nowMs()) throw new Error(FAILED);
      this.accounts.withVerifiedOwner(
        toAccountId(randomUUID()),
        session.characterId,
        ownerHash,
        (id) => {
          this.insertBinding({ sessionId: session.id, accountId: id }, end);
        },
      );
    });
  }

  /** The legacy auth session is checked by the caller. Older bindings with no proof do not qualify. */
  verifiedAccountOf(session: SessionMetadata): Promise<AccountId | null> {
    return local(() => {
      const row = this.db
        .prepare(
          `SELECT s.account_id FROM account_sessions s
         JOIN account_character_claims c ON c.account_id = s.account_id
         WHERE s.session_id = ? AND s.expires_at_ms > ?
           AND c.character_id = ? AND c.eve_owner_hash IS NOT NULL`,
        )
        .get(session.id, this.nowMs(), session.characterId);
      return row ? toAccountId(text.parse(row.account_id)) : null;
    });
  }

  private insertBinding(binding: AccountSessionBinding, end: number): void {
    this.db
      .prepare(
        "INSERT INTO account_sessions (session_id, account_id, expires_at_ms) VALUES (?, ?, ?)",
      )
      .run(binding.sessionId, binding.accountId, end);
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
      const ownerHash = ownerProof.parse(verified.characterOwnerHash);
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
        ownerHash,
        () =>
          this.currentAccount(binding.sessionId, this.nowMs()) === binding.accountId
            ? null
            : ("sessionEnded" as const),
        () => {
          this.db
            .prepare(
              `INSERT INTO account_character_grants
            (character_id, character_name, scopes_json, protected_refresh_token, revision) VALUES (?, ?, ?, ?, ?)`,
            )
            .run(verified.characterId, characterName, JSON.stringify(scopes), stored, randomUUID());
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
