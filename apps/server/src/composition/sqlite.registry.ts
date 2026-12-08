import type { DatabaseSync } from "node:sqlite";
import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../cartography/application/jump-bridge-set-repository.port";
import {
  CARTOGRAPHY_SQLITE_DB_TOKEN,
  SqliteJumpBridgeSetRepository,
} from "../cartography/infrastructure/jump-bridge/sqlite-jump-bridge-set.repository";
import type { Container } from "../di/container";
import { SESSION_REPOSITORY_TOKEN } from "../identity/application/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "../identity/application/settings-repository.port";
import { SqliteSessionRepository } from "../identity/infrastructure/session/sqlite-session.repository";
import { SqliteSettingsRepository } from "../identity/infrastructure/settings/sqlite-settings.repository";
import { SQLITE_DATABASE_TOKEN } from "../identity/infrastructure/sqlite-database.loader";

/**
 * Registers SQLite storage repositories backed by `db` (ADR 0009).
 * Used locally with a file DB and in tests with `:memory:`.
 * Cloud entry points swap this registry for their own storage registry (e.g. DynamoDB or KV).
 */
export function registerSqliteStorage(container: Container, db: DatabaseSync): void {
  container.register(SQLITE_DATABASE_TOKEN, { useValue: db });
  container.register(CARTOGRAPHY_SQLITE_DB_TOKEN, { useValue: db });
  container.register(SESSION_REPOSITORY_TOKEN, { useClass: SqliteSessionRepository });
  container.register(SETTINGS_REPOSITORY_TOKEN, { useClass: SqliteSettingsRepository });
  container.register(JUMP_BRIDGE_SET_REPOSITORY_TOKEN, { useClass: SqliteJumpBridgeSetRepository });
}
