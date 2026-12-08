import { describe, expect, it } from "vitest";
import { Container } from "../di/container";
import { SESSION_REPOSITORY_TOKEN } from "../identity/application/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "../identity/application/settings-repository.port";
import { ownerIdForCharacter } from "../identity/domain/owner-id.value";
import { startSession, toSessionId } from "../identity/domain/session.entity";
import { createSettings } from "../identity/domain/settings.entity";
import { SqliteSessionRepository } from "../identity/infrastructure/session/sqlite-session.repository";
import { SqliteSettingsRepository } from "../identity/infrastructure/settings/sqlite-settings.repository";
import {
  openSqliteDatabase,
  SQLITE_DATABASE_TOKEN,
} from "../identity/infrastructure/sqlite-database.loader";
import { toCharacterId } from "../shared-kernel/character-id.value";
import { registerSqliteStorage } from "./sqlite.registry";

describe("registerSqliteStorage", () => {
  it("registers the database and SQLite repositories that persist into :memory: SQLite", async () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const container = new Container();
      registerSqliteStorage(container, db);

      expect(container.resolve(SQLITE_DATABASE_TOKEN)).toBe(db);
      const sessions = container.resolve(SESSION_REPOSITORY_TOKEN);
      const settings = container.resolve(SETTINGS_REPOSITORY_TOKEN);
      expect(sessions).toBeInstanceOf(SqliteSessionRepository);
      expect(settings).toBeInstanceOf(SqliteSettingsRepository);

      const session = startSession({
        id: toSessionId("0".repeat(64)),
        characterId: toCharacterId(90000001),
        characterName: "Test Pilot",
        scopes: [],
        refreshToken: null,
        createdAt: new Date("2026-12-08T00:00:00Z"),
      });
      await sessions.put(session);
      expect(await sessions.get(session.id)).toEqual(session);

      const ownerId = ownerIdForCharacter(toCharacterId(90000001));
      const saved = createSettings({
        ownerId,
        intelChannels: ["Delve"],
        watchRange: 3,
        locale: "en",
      });
      await settings.put(saved);
      expect(await settings.get(ownerId)).toEqual(saved);
    } finally {
      db.close();
    }
  });
});
