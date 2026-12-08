import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import type { SettingsRepository } from "../application/settings-repository.port";
import type { OwnerId } from "../domain/owner-id.value";
import { createSettings, type Settings } from "../domain/settings.entity";
import { SQLITE_DATABASE_TOKEN } from "./sqlite-database.loader";

/** Settings in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemorySettingsRepository implements SettingsRepository {
  private readonly items = new Map<OwnerId, Settings>();

  get(ownerId: OwnerId): Promise<Settings | null> {
    return Promise.resolve(this.items.get(ownerId) ?? null);
  }

  put(settings: Settings): Promise<void> {
    this.items.set(settings.ownerId, settings);
    return Promise.resolve();
  }

  delete(ownerId: OwnerId): Promise<void> {
    this.items.delete(ownerId);
    return Promise.resolve();
  }
}

/**
 * The version of the stored JSON (column `shape`, ADR 0009). Raise it when the body changes; a
 * row of another shape reads as unsaved (so default settings are returned).
 */
const SETTINGS_SHAPE = 1;

const rowSchema = z.object({ shape: z.number(), body: z.string() });
const bodySchema = z.object({
  intelChannels: z.array(z.string()),
  watchRange: z.number(),
  locale: z.string(),
});

/**
 * Settings in SQLite (node:sqlite), one JSON document per row of the `settings` table (ADR 0009).
 * Settings do not expire, so `expires_at` is always NULL.
 */
@injectable()
export class SqliteSettingsRepository implements SettingsRepository {
  constructor(@inject(SQLITE_DATABASE_TOKEN) private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS settings (
      id TEXT PRIMARY KEY,
      shape INTEGER NOT NULL,
      body TEXT NOT NULL,
      expires_at INTEGER
    )`);
  }

  /** Rejects when a row of the current shape holds no valid settings (a bug, not a user error). */
  get(ownerId: OwnerId): Promise<Settings | null> {
    return promised(() => {
      const found = this.db.prepare("SELECT shape, body FROM settings WHERE id = ?").get(ownerId);
      if (found === undefined) return null;
      const row = rowSchema.parse(found);
      if (row.shape !== SETTINGS_SHAPE) return null;
      const body = bodySchema.parse(JSON.parse(row.body));
      return createSettings({ ownerId, ...body });
    });
  }

  put(settings: Settings): Promise<void> {
    return promised(() => {
      const body: z.infer<typeof bodySchema> = {
        intelChannels: [...settings.intelChannels],
        watchRange: settings.watchRange,
        locale: settings.locale,
      };
      this.db
        .prepare(
          "INSERT OR REPLACE INTO settings (id, shape, body, expires_at) VALUES (?, ?, ?, NULL)",
        )
        .run(settings.ownerId, SETTINGS_SHAPE, JSON.stringify(body));
    });
  }

  delete(ownerId: OwnerId): Promise<void> {
    return promised(() => {
      this.db.prepare("DELETE FROM settings WHERE id = ?").run(ownerId);
    });
  }
}

/** Runs synchronous SQLite work as a promise, so its errors reject as a cloud store's would. */
function promised<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}
