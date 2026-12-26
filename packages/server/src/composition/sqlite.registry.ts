import type { DatabaseSync } from "node:sqlite";
import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../application/cartography/jump-bridge-set-repository.port";
import {
  CARTOGRAPHY_SQLITE_DB_TOKEN,
  SqliteJumpBridgeSetRepository,
} from "../infrastructure/cartography/jump-bridge/sqlite-jump-bridge-set.repository";
import type { Container } from "../di/container";
import {
  REFRESH_TOKEN_PROTECTOR_TOKEN,
  type RefreshTokenProtector,
} from "../application/identity/refresh-token-protector.port";
import { LINKED_SESSION_REPOSITORY_TOKEN } from "../application/identity/linked-session-repository.port";
import { SqliteLinkedSessionRepository } from "../infrastructure/identity/session/sqlite-linked-session.repository";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { CHARACTER_OWNER_REPOSITORY_TOKEN } from "../application/identity/character-owner-repository.port";
import { OWNED_DATA_LIFETIME_TOKEN } from "../application/identity/owned-data-lifetime.port";
import { TERMS_ACCEPTANCE_REPOSITORY_TOKEN } from "../application/identity/terms-acceptance-repository.port";
import { SqliteTermsAcceptanceRepository } from "../infrastructure/identity/terms/sqlite-terms-acceptance.repository";
import { SETTINGS_REPOSITORY_TOKEN } from "../application/identity/settings-repository.port";
import { SqliteSessionRepository } from "../infrastructure/identity/session/sqlite-session.repository";
import { SqliteSettingsRepository } from "../infrastructure/identity/settings/sqlite-settings.repository";
import { SQLITE_DATABASE_TOKEN } from "../infrastructure/identity/sqlite-database.loader";
import { UnencryptedLocalRefreshTokenProtector } from "../infrastructure/identity/unencrypted-refresh-token-protector.client";

/**
 * Registers SQLite storage repositories backed by `db` (ADR 0009).
 * Used locally with a file DB and in tests with `:memory:`.
 *
 * By default, binds `REFRESH_TOKEN_PROTECTOR_TOKEN` to `UnencryptedLocalRefreshTokenProtector`
 * (ADR 0009, ADR 0024, docs/cloud/architecture.md: local SQLite does not encrypt tokens at rest,
 * preserving compatibility with existing on-disk `shape = 1` sessions). Cloud entry points swap
 * this registry for a cloud storage registry with a KMS-backed `RefreshTokenProtector`.
 */
export function registerSqliteStorage(
  container: Container,
  db: DatabaseSync,
  tokenProtector?: RefreshTokenProtector,
): void {
  container.register(SQLITE_DATABASE_TOKEN, { useValue: db });
  container.register(CARTOGRAPHY_SQLITE_DB_TOKEN, { useValue: db });
  container.register(
    REFRESH_TOKEN_PROTECTOR_TOKEN,
    tokenProtector === undefined
      ? { useClass: UnencryptedLocalRefreshTokenProtector }
      : { useValue: tokenProtector },
  );
  container.register(SESSION_REPOSITORY_TOKEN, { useClass: SqliteSessionRepository });
  container.register(LINKED_SESSION_REPOSITORY_TOKEN, { useClass: SqliteLinkedSessionRepository });
  container.register(SETTINGS_REPOSITORY_TOKEN, { useClass: SqliteSettingsRepository });
  container.register(OWNED_DATA_LIFETIME_TOKEN, { useValue: null });
  container.register(CHARACTER_OWNER_REPOSITORY_TOKEN, { useValue: null });
  container.register(TERMS_ACCEPTANCE_REPOSITORY_TOKEN, {
    useClass: SqliteTermsAcceptanceRepository,
  });
  container.register(JUMP_BRIDGE_SET_REPOSITORY_TOKEN, { useClass: SqliteJumpBridgeSetRepository });
}
