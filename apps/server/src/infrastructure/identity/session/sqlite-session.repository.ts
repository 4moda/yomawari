import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inject } from "../../../di/inject";
import { injectable } from "../../../di/injectable";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  REFRESH_TOKEN_PROTECTOR_TOKEN,
  type RefreshTokenProtector,
} from "../../../application/identity/refresh-token-protector.port";
import type {
  ConditionalPutResult,
  SessionRepository,
  VersionedSession,
} from "../../../application/identity/session-repository.port";
import {
  createSession,
  InvalidSessionError,
  type Session,
  type SessionId,
} from "@yomawari/domain/identity/session.entity";
import { SQLITE_DATABASE_TOKEN } from "../sqlite-database.loader";

/**
 * The version of the stored JSON (column `shape`, ADR 0009). Raise it when the body changes; a
 * row of another shape reads as no session, so the user logs in again.
 */
const SESSION_SHAPE = 1;

const columnSchema = z.object({ name: z.string() });
const rowSchema = z.object({
  shape: z.number(),
  body: z.string(),
  version: z.number().int().min(1),
});
const bodySchema = z.object({
  characterId: z.number(),
  characterName: z.string(),
  refreshToken: z.string().nullable(), // null added in 11a-2a; older rows still read
  scopes: z.array(z.string()),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

/**
 * Sessions in SQLite (node:sqlite), one JSON document per row of the `sessions` table (ADR 0009).
 * The caller opens the database, so all repositories can share one file.
 */
@injectable()
export class SqliteSessionRepository implements SessionRepository {
  constructor(
    @inject(SQLITE_DATABASE_TOKEN) private readonly db: DatabaseSync,
    @inject(REFRESH_TOKEN_PROTECTOR_TOKEN)
    private readonly tokenProtector: RefreshTokenProtector,
    private readonly now: () => Date = () => new Date(),
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      shape INTEGER NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER,
      version INTEGER NOT NULL DEFAULT 1
    )`);
    ensureVersionColumn(db);
  }

  /** Rejects when a row of the current shape holds no valid session (a bug, not a user error). */
  async get(id: SessionId): Promise<Session | null> {
    const found = await this.getVersioned(id);
    return found?.session ?? null;
  }

  /** Rejects when a row of the current shape holds no valid session (a bug, not a user error). */
  async getVersioned(id: SessionId): Promise<VersionedSession | null> {
    const found = this.db.prepare("SELECT shape, body, version FROM sessions WHERE id = ?").get(id);
    if (found === undefined) return null;
    const row = rowSchema.parse(found);
    if (row.shape !== SESSION_SHAPE) return null;
    return {
      session: await deserializeBody(id, row.body, this.tokenProtector),
      version: row.version,
    };
  }

  async put(session: Session): Promise<void> {
    const body = await serializeBody(session, this.tokenProtector);
    // Expired rows are cleaned up only here: enough for the few logins on one PC.
    this.db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(this.now().getTime());
    this.db
      .prepare(
        `INSERT INTO sessions (id, shape, body, expires_at, version)
         VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET
           shape = excluded.shape,
           body = excluded.body,
           expires_at = excluded.expires_at,
           version = sessions.version + 1`,
      )
      .run(session.id, SESSION_SHAPE, body, session.expiresAt.getTime());
  }

  async putIfVersion(session: Session, expectedVersion: number): Promise<ConditionalPutResult> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      return { kind: "conflict" };
    }
    const body = await serializeBody(session, this.tokenProtector);
    const result = this.db
      .prepare(
        `UPDATE sessions
         SET body = ?, expires_at = ?, version = version + 1
         WHERE id = ? AND shape = ? AND version = ?`,
      )
      .run(body, session.expiresAt.getTime(), session.id, SESSION_SHAPE, expectedVersion);
    if (Number(result.changes) !== 1) return { kind: "conflict" };
    return { kind: "updated", version: expectedVersion + 1 };
  }

  delete(id: SessionId): Promise<void> {
    return promised(() => {
      this.db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    });
  }
}

/**
 * Adds the `version` column in-place on pre-CAS databases so active `shape = 1` sessions survive
 * startup with `version = 1`.
 */
function ensureVersionColumn(db: DatabaseSync): void {
  const columns = db
    .prepare("PRAGMA table_info(sessions)")
    .all()
    .map((row) => columnSchema.parse(row));
  if (!columns.some((column) => column.name === "version")) {
    db.exec("ALTER TABLE sessions ADD COLUMN version INTEGER NOT NULL DEFAULT 1");
  }
}

/**
 * Serializes a session body for persistence, delegating non-null `refreshToken` protection to the
 * injected `RefreshTokenProtector` (ADR 0024). Never falls back to plaintext on protector failure.
 */
async function serializeBody(
  session: Session,
  tokenProtector: RefreshTokenProtector,
): Promise<string> {
  const { characterId, characterName, refreshToken, scopes, createdAt, expiresAt } = session;
  let storedRefreshToken: string | null = null;
  if (refreshToken !== null) {
    if (refreshToken === "") {
      throw new InvalidSessionError("The refresh token is empty");
    }
    storedRefreshToken = await tokenProtector.protect(refreshToken);
    if (storedRefreshToken === "") {
      throw new Error("Refresh token protection returned an empty value");
    }
  }
  const body: z.infer<typeof bodySchema> = {
    characterId,
    characterName,
    refreshToken: storedRefreshToken,
    scopes: [...scopes],
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
  return JSON.stringify(body);
}

/**
 * Deserializes a session body from persistence, restoring non-null `refreshToken` values through
 * the injected `RefreshTokenProtector` (ADR 0024). Never falls back to plaintext on failure.
 */
async function deserializeBody(
  id: SessionId,
  rawBody: string,
  tokenProtector: RefreshTokenProtector,
): Promise<Session> {
  const body = bodySchema.parse(JSON.parse(rawBody));
  let refreshToken: string | null = null;
  if (body.refreshToken !== null) {
    if (body.refreshToken === "") {
      throw new InvalidSessionError("The refresh token is empty");
    }
    refreshToken = await tokenProtector.unprotect(body.refreshToken);
  }
  return createSession({
    ...body,
    refreshToken,
    id,
    characterId: toCharacterId(body.characterId),
    createdAt: new Date(body.createdAt),
    expiresAt: new Date(body.expiresAt),
  });
}

/** Runs synchronous SQLite work as a promise, so its errors reject as a cloud store's would. */
function promised<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}
