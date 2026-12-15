import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { SystemKillListRepository } from "../../application/activity/system-kill-list-repository.port";
import { createKillmail } from "@yomawari/domain/activity/killmail.entity";
import {
  killListExpiresAt,
  type SystemKillList,
} from "@yomawari/domain/activity/system-kill-list.value";

/** Local SQLite database token for the activity context. */
export const ACTIVITY_SQLITE_DB_TOKEN = createToken<DatabaseSync>("activity.SqliteDatabase");

/** The version of the stored JSON (column `shape`, ADR 0009). Raise it when the body changes. */
const SHAPE = 1;

const id = z.number().nullable();
const participantSchema = z.object({
  characterId: id,
  corporationId: id,
  allianceId: id,
  shipTypeId: id,
  shipGroupId: id,
});
const bodySchema = z.object({
  fetchedAt: z.iso.datetime(),
  completeUntil: z.iso.datetime(),
  kills: z.array(
    z.object({
      id: z.number(),
      occurredAt: z.iso.datetime(),
      victim: participantSchema,
      attackers: z.array(participantSchema),
      totalValue: z.number(),
    }),
  ),
});
const rowSchema = z.object({ shape: z.literal(SHAPE), body: z.string() });

/**
 * Killmail lists in SQLite, one JSON document per system in `system_kill_lists` (ADR 0009). A row
 * that cannot be read counts as none: the list can be asked for again.
 */
@injectable()
export class SqliteSystemKillListRepository implements SystemKillListRepository {
  constructor(@inject(ACTIVITY_SQLITE_DB_TOKEN) private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS system_kill_lists (
      id TEXT PRIMARY KEY,
      shape INTEGER NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER
    )`);
  }

  get(systemId: SystemId): Promise<SystemKillList | null> {
    return promised(() => {
      const found = this.db
        .prepare("SELECT shape, body FROM system_kill_lists WHERE id = ?")
        .get(String(systemId));
      if (found === undefined) return null;
      try {
        const body = bodySchema.parse(JSON.parse(rowSchema.parse(found).body));
        return {
          systemId,
          fetchedAt: new Date(body.fetchedAt),
          completeUntil: new Date(body.completeUntil),
          kills: body.kills.map((kill) =>
            createKillmail({ ...kill, systemId, occurredAt: new Date(kill.occurredAt) }),
          ),
        };
      } catch (error) {
        console.warn(`Ignoring the saved kills of system ${String(systemId)}: ${String(error)}`);
        return null;
      }
    });
  }

  put(list: SystemKillList): Promise<void> {
    return promised(() => {
      const body: z.input<typeof bodySchema> = {
        fetchedAt: list.fetchedAt.toISOString(),
        completeUntil: list.completeUntil.toISOString(),
        kills: list.kills.map(({ id, occurredAt, victim, attackers, totalValue }) => ({
          id,
          occurredAt: occurredAt.toISOString(),
          victim,
          attackers: [...attackers],
          totalValue,
        })),
      };
      this.db
        .prepare(
          "INSERT OR REPLACE INTO system_kill_lists (id, shape, body, expires_at) VALUES (?, ?, ?, ?)",
        )
        .run(String(list.systemId), SHAPE, JSON.stringify(body), killListExpiresAt(list).getTime());
    });
  }
}

/** Runs synchronous SQLite work as a promise, so its errors reject as a cloud store's would. */
function promised<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}
