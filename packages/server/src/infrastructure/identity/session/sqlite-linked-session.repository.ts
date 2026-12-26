import type { DatabaseSync } from "node:sqlite";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import { z } from "zod";
import type {
  LinkedSession,
  LinkedSessionRepository,
} from "../../../application/identity/linked-session-repository.port";
import { inject } from "../../../di/inject";
import { injectable } from "../../../di/injectable";
import { SQLITE_DATABASE_TOKEN } from "../sqlite-database.loader";
import { loadLinkedSessions } from "./linked-session.loader";

/** The version of the stored JSON (column `shape`, ADR 0009). Another shape reads as none. */
const SHAPE = 1;
const rowSchema = z.object({ shape: z.number(), body: z.string() });

/** Added characters in SQLite, one JSON document per main session (ADR 0009). */
@injectable()
export class SqliteLinkedSessionRepository implements LinkedSessionRepository {
  constructor(
    @inject(SQLITE_DATABASE_TOKEN) private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS linked_sessions (
      id TEXT PRIMARY KEY,
      shape INTEGER NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER
    )`);
  }

  // async, so that the errors of the synchronous node:sqlite reject as a cloud store's would.
  // eslint-disable-next-line @typescript-eslint/require-await
  async get(mainId: SessionId): Promise<readonly LinkedSession[]> {
    const found = this.db
      .prepare("SELECT shape, body FROM linked_sessions WHERE id = ?")
      .get(mainId);
    if (found === undefined) return [];
    const row = rowSchema.parse(found);
    return row.shape === SHAPE ? loadLinkedSessions(row.body) : [];
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async put(mainId: SessionId, linked: readonly LinkedSession[], expiresAt: Date): Promise<void> {
    this.db.prepare("DELETE FROM linked_sessions WHERE expires_at <= ?").run(this.now().getTime());
    this.db
      .prepare(
        "INSERT OR REPLACE INTO linked_sessions (id, shape, body, expires_at) VALUES (?, ?, ?, ?)",
      )
      .run(mainId, SHAPE, JSON.stringify(linked), expiresAt.getTime());
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async delete(mainId: SessionId): Promise<void> {
    this.db.prepare("DELETE FROM linked_sessions WHERE id = ?").run(mainId);
  }
}
