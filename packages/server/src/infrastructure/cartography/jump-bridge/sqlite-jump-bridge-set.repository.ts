import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inject } from "../../../di/inject";
import { injectable } from "../../../di/injectable";
import { createToken } from "../../../di/token";
import type { OwnerId } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import type { JumpBridgeSetRepository } from "../../../application/cartography/jump-bridge-set-repository.port";
import {
  restoreJumpBridgeSet,
  type JumpBridgeSet,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";

/** Local SQLite database token for the cartography context (keeps cartography isolated from identity). */
export const CARTOGRAPHY_SQLITE_DB_TOKEN = createToken<DatabaseSync>("cartography.SqliteDatabase");

/**
 * The version of the stored JSON (column `shape`, ADR 0009). Raise it when the body changes; a
 * row of another shape reads as unsaved (so an empty JumpBridgeSet is returned).
 */
const JUMP_BRIDGE_SET_SHAPE = 1;

const rowSchema = z.object({ shape: z.number(), body: z.string() });
// Optional provenance is backwards compatible with legacy shape-1 documents.
const bodySchema = z.object({
  lastVerifiedSyncAtMs: z.number().optional(),
  bridges: z.array(z.object({ from: z.number(), to: z.number() })),
});

/**
 * JumpBridgeSets in SQLite (node:sqlite), one JSON document per row of the `jump_bridge_sets`
 * table (ADR 0009). Jump bridges do not expire, so `expires_at` is always NULL.
 */
@injectable()
export class SqliteJumpBridgeSetRepository implements JumpBridgeSetRepository {
  constructor(@inject(CARTOGRAPHY_SQLITE_DB_TOKEN) private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS jump_bridge_sets (
      id TEXT PRIMARY KEY,
      shape INTEGER NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER
    )`);
  }

  /** Rejects when a row of the current shape holds no valid JumpBridgeSet (a bug, not a user error). */
  get(ownerId: OwnerId): Promise<JumpBridgeSet | null> {
    return promised(() => {
      const found = this.db
        .prepare("SELECT shape, body FROM jump_bridge_sets WHERE id = ?")
        .get(ownerId);
      if (found === undefined) return null;
      const row = rowSchema.parse(found);
      if (row.shape !== JUMP_BRIDGE_SET_SHAPE) return null;
      const body = bodySchema.parse(JSON.parse(row.body));
      return restoreJumpBridgeSet(ownerId, body.bridges, body.lastVerifiedSyncAtMs);
    });
  }

  put(set: JumpBridgeSet): Promise<void> {
    return promised(() => {
      this.putSynchronously(set);
    });
  }

  /** Lets the local account fixture commit in the same SQLite transaction as its selection check. */
  putSynchronously(set: JumpBridgeSet): void {
    const body: z.infer<typeof bodySchema> = {
      lastVerifiedSyncAtMs: set.lastVerifiedSyncAtMs,
      bridges: set.bridges.map(({ from, to }) => ({ from, to })),
    };
    this.db
      .prepare(
        "INSERT OR REPLACE INTO jump_bridge_sets (id, shape, body, expires_at) VALUES (?, ?, ?, NULL)",
      )
      .run(set.ownerId, JUMP_BRIDGE_SET_SHAPE, JSON.stringify(body));
  }

  delete(ownerId: OwnerId): Promise<void> {
    return promised(() => {
      this.db.prepare("DELETE FROM jump_bridge_sets WHERE id = ?").run(ownerId);
    });
  }
}

/** Runs synchronous SQLite work as a promise, so its errors reject as a cloud store's would. */
function promised<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}
