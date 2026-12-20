import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type {
  AccountGrantCredential,
  AccountGrantKey,
  AccountGrantMetadata,
  AccountGrantRepository,
} from "../../../application/identity/account-grant-repository.port";
import type { RefreshTokenProtector } from "../../../application/identity/refresh-token-protector.port";
import { ensureSqliteAccountGrantTable } from "./sqlite-account-grant.loader";

const FAILED = "Unable to read or rotate the local account grant.";
const scopesSchema = z.array(z.string().min(1).regex(/^\S+$/));
const nonempty = z.string().min(1);
const fromOwnedGrant = `FROM account_character_grants g
  JOIN account_character_claims c ON c.character_id = g.character_id
  WHERE c.account_id = ? AND c.character_id = ? AND c.eve_owner_hash IS NOT NULL`;

function scopesOf(value: unknown): readonly string[] {
  const scopes = scopesSchema.parse(value);
  if (new Set(scopes).size !== scopes.length) throw new Error(FAILED);
  return Object.freeze([...scopes]);
}

export class SqliteAccountGrantRepository implements AccountGrantRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly protector: RefreshTokenProtector,
  ) {
    ensureSqliteAccountGrantTable(db);
  }

  async metadata(key: AccountGrantKey): Promise<AccountGrantMetadata | null> {
    return this.safe(() => Promise.resolve(this.readMetadata(key)));
  }

  async credential(key: AccountGrantKey): Promise<AccountGrantCredential | null> {
    return this.safe(async () => {
      const row = this.db
        .prepare(
          `SELECT g.revision, g.scopes_json, g.protected_refresh_token, c.eve_owner_hash
        ${fromOwnedGrant}`,
        )
        .get(key.accountId, key.characterId);
      if (!row || row.protected_refresh_token === null) return null;
      const stored = metadataOf(row);
      const refreshToken = nonempty.parse(
        await this.protector.unprotect(nonempty.parse(row.protected_refresh_token)),
      );
      if (this.readMetadata(key)?.revision !== stored.revision) return null;
      return Object.freeze({
        ...stored,
        refreshToken,
        characterOwnerHash: nonempty.parse(row.eve_owner_hash),
      });
    });
  }

  async rotate(
    key: AccountGrantKey,
    revision: string,
    scopes: readonly string[],
    refreshToken: string | null,
  ): Promise<string | null> {
    return this.safe(async () => {
      const current = this.readMetadata(key);
      if (!current || current.revision !== revision) return null;
      const nextScopes = scopesOf(scopes);
      if (nextScopes.some((scope) => !current.scopes.includes(scope))) return null;
      const next =
        refreshToken === null
          ? null
          : nonempty.parse(await this.protector.protect(nonempty.parse(refreshToken)));
      const nextRevision = randomUUID();
      const written = this.db
        .prepare(
          `UPDATE account_character_grants
        SET protected_refresh_token = coalesce(?, protected_refresh_token),
            scopes_json = ?, revision = ?
        WHERE character_id = ? AND revision = ? AND protected_refresh_token IS NOT NULL
          AND EXISTS (SELECT 1 FROM account_character_claims
            WHERE account_id = ? AND character_id = ? AND eve_owner_hash IS NOT NULL)`,
        )
        .run(
          next,
          JSON.stringify(nextScopes),
          nextRevision,
          key.characterId,
          revision,
          key.accountId,
          key.characterId,
        );
      return written.changes === 1 ? nextRevision : null;
    });
  }

  private readMetadata(key: AccountGrantKey): AccountGrantMetadata | null {
    const row = this.db
      .prepare(`SELECT g.revision, g.scopes_json ${fromOwnedGrant}`)
      .get(key.accountId, key.characterId);
    return row ? metadataOf(row) : null;
  }

  private async safe<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw new Error(FAILED);
    }
  }
}

function metadataOf(row: Record<string, unknown>): AccountGrantMetadata {
  return Object.freeze({
    revision: z.string().parse(row.revision),
    scopes: scopesOf(JSON.parse(nonempty.parse(row.scopes_json))),
  });
}
