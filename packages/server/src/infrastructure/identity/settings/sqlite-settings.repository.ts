import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { inject } from "../../../di/inject";
import { injectable } from "../../../di/injectable";
import type { SettingsRepository } from "../../../application/identity/settings-repository.port";
import type { AccountId } from "@yomawari/shared/domain/identity/account.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  ownerIdForCharacter,
  toOwnerId,
  type OwnerId,
} from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  createSettings,
  defaultSettings,
  ALERT_JUMPS_DEFAULT,
  DEFAULT_THEME,
  REPORT_MINUTES_DEFAULT,
  type Settings,
} from "@yomawari/shared/domain/identity/settings.entity";
import { SQLITE_DATABASE_TOKEN } from "../sqlite-database.loader";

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
  // Added later: a row saved before has none, and keeps its other settings.
  reportMinutes: z.number().default(REPORT_MINUTES_DEFAULT),
  alertJumps: z.number().default(ALERT_JUMPS_DEFAULT),
  alertSound: z.boolean().default(true),
  theme: z.string().default(DEFAULT_THEME),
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
    return promised(() => this.read(ownerId));
  }

  put(settings: Settings): Promise<void> {
    return promised(() => {
      this.db
        .prepare(
          "INSERT OR REPLACE INTO settings (id, shape, body, expires_at) VALUES (?, ?, ?, NULL)",
        )
        .run(settings.ownerId, SETTINGS_SHAPE, bodyOf(settings));
    });
  }

  /** Called synchronously inside the new verified account's owning SQLite transaction. An existing
   * row, even of an unknown shape, is never replaced or used as permission to read legacy settings. */
  initializeAccount(accountId: AccountId, firstVerifiedCharacter: CharacterId): boolean {
    const owner = localAccountSettingsOwner(accountId);
    if (this.db.prepare("SELECT 1 FROM settings WHERE id = ?").get(owner)) return false;
    const legacy = this.read(ownerIdForCharacter(firstVerifiedCharacter));
    const initial =
      legacy === null ? defaultSettings(owner) : createSettings({ ...legacy, ownerId: owner });
    return (
      this.db
        .prepare(
          `INSERT INTO settings (id, shape, body, expires_at)
      VALUES (?, ?, ?, NULL) ON CONFLICT(id) DO NOTHING`,
        )
        .run(owner, SETTINGS_SHAPE, bodyOf(initial)).changes === 1
    );
  }

  /** A not-yet-initialized account may not create a settings document by saving. */
  updateAccount(accountId: AccountId, settings: Omit<Settings, "ownerId">): boolean {
    return (
      this.db
        .prepare("UPDATE settings SET body = ? WHERE id = ? AND shape = ?")
        .run(bodyOf(settings), localAccountSettingsOwner(accountId), SETTINGS_SHAPE).changes === 1
    );
  }

  private read(ownerId: OwnerId): Settings | null {
    const found = this.db.prepare("SELECT shape, body FROM settings WHERE id = ?").get(ownerId);
    if (found === undefined) return null;
    const row = rowSchema.parse(found);
    if (row.shape !== SETTINGS_SHAPE) return null;
    const body = bodySchema.parse(JSON.parse(row.body));
    return createSettings({ ownerId, ...body });
  }

  delete(ownerId: OwnerId): Promise<void> {
    return promised(() => {
      this.db.prepare("DELETE FROM settings WHERE id = ?").run(ownerId);
    });
  }
}

export function localAccountSettingsOwner(id: AccountId): OwnerId {
  return toOwnerId(`account:${id}`);
}

function bodyOf(settings: Omit<Settings, "ownerId">): string {
  const body: z.infer<typeof bodySchema> = {
    intelChannels: [...settings.intelChannels],
    watchRange: settings.watchRange,
    locale: settings.locale,
    reportMinutes: settings.reportMinutes,
    alertJumps: settings.alertJumps,
    alertSound: settings.alertSound,
    theme: settings.theme,
  };
  return JSON.stringify(body);
}

/** Runs synchronous SQLite work as a promise, so its errors reject as a cloud store's would. */
function promised<T>(work: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(work());
  });
}
