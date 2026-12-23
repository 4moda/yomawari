import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inject } from "../../../di/inject";
import { injectable } from "../../../di/injectable";
import type { TermsAcceptanceRepository } from "../../../application/identity/terms-acceptance-repository.port";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { TermsAcceptance } from "@yomawari/shared/domain/identity/terms-acceptance.entity";
import { SQLITE_DATABASE_TOKEN } from "../sqlite-database.loader";

/** The version of the stored JSON (column `shape`, ADR 0009). Another shape reads as not accepted. */
const SHAPE = 1;
const rowSchema = z.object({ shape: z.number(), body: z.string() });
const bodySchema = z.object({ version: z.string(), acceptedAt: z.iso.datetime() });

/** Accepted terms in SQLite, one JSON document per row (ADR 0009). They do not expire. */
@injectable()
export class SqliteTermsAcceptanceRepository implements TermsAcceptanceRepository {
  constructor(@inject(SQLITE_DATABASE_TOKEN) private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS terms_acceptances (
      id TEXT PRIMARY KEY,
      shape INTEGER NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER
    )`);
  }

  // async, so that the errors of the synchronous node:sqlite reject as a cloud store's would.
  // eslint-disable-next-line @typescript-eslint/require-await
  async get(ownerId: OwnerId): Promise<TermsAcceptance | null> {
    const found = this.db
      .prepare("SELECT shape, body FROM terms_acceptances WHERE id = ?")
      .get(ownerId);
    if (found === undefined) return null;
    const row = rowSchema.parse(found);
    if (row.shape !== SHAPE) return null;
    const { version, acceptedAt } = bodySchema.parse(JSON.parse(row.body));
    return { ownerId, version, acceptedAt: new Date(acceptedAt) };
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async put({ ownerId, version, acceptedAt }: TermsAcceptance): Promise<void> {
    const body: z.infer<typeof bodySchema> = { version, acceptedAt: acceptedAt.toISOString() };
    this.db
      .prepare(
        "INSERT OR REPLACE INTO terms_acceptances (id, shape, body, expires_at) VALUES (?, ?, ?, NULL)",
      )
      .run(ownerId, SHAPE, JSON.stringify(body));
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async delete(ownerId: OwnerId): Promise<void> {
    this.db.prepare("DELETE FROM terms_acceptances WHERE id = ?").run(ownerId);
  }
}
