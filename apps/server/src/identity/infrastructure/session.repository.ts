import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { toCharacterId } from "../../shared-kernel/character-id.value";
import type { SessionRepository } from "../application/session-repository.port";
import { createSession, type Session, type SessionId } from "../domain/session.entity";
import { SQLITE_DATABASE_TOKEN } from "./sqlite-database.loader";

/** Sessions in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<SessionId, Session>();

  get(id: SessionId): Promise<Session | null> {
    return Promise.resolve(this.sessions.get(id) ?? null);
  }

  put(session: Session): Promise<void> {
    this.sessions.set(session.id, session);
    return Promise.resolve();
  }

  delete(id: SessionId): Promise<void> {
    this.sessions.delete(id);
    return Promise.resolve();
  }
}

/**
 * The version of the stored JSON (column `shape`, ADR 0009). Raise it when the body changes; a
 * row of another shape reads as no session, so the user logs in again.
 */
const SESSION_SHAPE = 1;

const rowSchema = z.object({ shape: z.number(), body: z.string() });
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
    private readonly now: () => Date = () => new Date(),
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      shape INTEGER NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER
    )`);
  }

  /** Rejects when a row of the current shape holds no valid session (a bug, not a user error). */
  get(id: SessionId): Promise<Session | null> {
    return promised(() => {
      const found = this.db.prepare("SELECT shape, body FROM sessions WHERE id = ?").get(id);
      if (found === undefined) return null;
      const row = rowSchema.parse(found);
      if (row.shape !== SESSION_SHAPE) return null;
      const body = bodySchema.parse(JSON.parse(row.body));
      return createSession({
        ...body,
        id,
        characterId: toCharacterId(body.characterId),
        createdAt: new Date(body.createdAt),
        expiresAt: new Date(body.expiresAt),
      });
    });
  }

  put(session: Session): Promise<void> {
    return promised(() => {
      // Expired rows are cleaned up only here: enough for the few logins on one PC.
      this.db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(this.now().getTime());
      const { id, characterId, characterName, refreshToken, scopes, createdAt, expiresAt } =
        session;
      const body: z.infer<typeof bodySchema> = {
        characterId,
        characterName,
        refreshToken,
        scopes: [...scopes],
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      };
      this.db
        .prepare(
          "INSERT OR REPLACE INTO sessions (id, shape, body, expires_at) VALUES (?, ?, ?, ?)",
        )
        .run(id, SESSION_SHAPE, JSON.stringify(body), expiresAt.getTime());
    });
  }

  delete(id: SessionId): Promise<void> {
    return promised(() => {
      this.db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    });
  }
}

/** Runs synchronous SQLite work as a promise, so its errors reject as a cloud store's would. */
function promised<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}
