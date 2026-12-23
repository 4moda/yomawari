import { describe, expect, it } from "vitest";
import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../application/cartography/jump-bridge-set-repository.port";
import { restoreJumpBridgeSet } from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import {
  CARTOGRAPHY_SQLITE_DB_TOKEN,
  SqliteJumpBridgeSetRepository,
} from "../infrastructure/cartography/jump-bridge/sqlite-jump-bridge-set.repository";
import { Container } from "../di/container";
import {
  REFRESH_TOKEN_PROTECTOR_TOKEN,
  type RefreshTokenProtector,
} from "../application/identity/refresh-token-protector.port";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "../application/identity/settings-repository.port";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import { startSession, toSessionId } from "@yomawari/shared/domain/identity/session.entity";
import { createSettings } from "@yomawari/shared/domain/identity/settings.entity";
import { SqliteSessionRepository } from "../infrastructure/identity/session/sqlite-session.repository";
import { SqliteSettingsRepository } from "../infrastructure/identity/settings/sqlite-settings.repository";
import {
  openSqliteDatabase,
  SQLITE_DATABASE_TOKEN,
} from "../infrastructure/identity/sqlite-database.loader";
import { UnencryptedLocalRefreshTokenProtector } from "../infrastructure/identity/unencrypted-refresh-token-protector.client";
import { toCharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { registerSqliteStorage } from "./sqlite.registry";

describe("registerSqliteStorage", () => {
  it("registers the database and SQLite repositories that persist into :memory: SQLite", async () => {
    const db = openSqliteDatabase(":memory:");
    try {
      const container = new Container();
      registerSqliteStorage(container, db);

      expect(container.resolve(SQLITE_DATABASE_TOKEN)).toBe(db);
      expect(container.resolve(CARTOGRAPHY_SQLITE_DB_TOKEN)).toBe(db);
      expect(container.resolve(REFRESH_TOKEN_PROTECTOR_TOKEN)).toBeInstanceOf(
        UnencryptedLocalRefreshTokenProtector,
      );
      const sessions = container.resolve(SESSION_REPOSITORY_TOKEN);
      const settings = container.resolve(SETTINGS_REPOSITORY_TOKEN);
      const jumpBridges = container.resolve(JUMP_BRIDGE_SET_REPOSITORY_TOKEN);
      expect(sessions).toBeInstanceOf(SqliteSessionRepository);
      expect(settings).toBeInstanceOf(SqliteSettingsRepository);
      expect(jumpBridges).toBeInstanceOf(SqliteJumpBridgeSetRepository);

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
        reportMinutes: 10,
        alertJumps: 5,
        alertSound: true,
        theme: "dark",
      });
      await settings.put(saved);
      expect(await settings.get(ownerId)).toEqual(saved);

      const bridgeSet = restoreJumpBridgeSet(ownerId, [{ from: 30000142, to: 30004759 }]);
      await jumpBridges.put(bridgeSet);
      expect(await jumpBridges.get(ownerId)).toEqual(bridgeSet);
    } finally {
      db.close();
    }
  });

  it("injects an explicit RefreshTokenProtector into SqliteSessionRepository", async () => {
    const db = openSqliteDatabase(":memory:");
    const protector: RefreshTokenProtector = {
      protect: (plaintext) => Promise.resolve(`wrapped:${plaintext}`),
      unprotect: (stored) =>
        stored.startsWith("wrapped:")
          ? Promise.resolve(stored.slice("wrapped:".length))
          : Promise.reject(new Error("unexpected format")),
    };
    try {
      const container = new Container();
      registerSqliteStorage(container, db, protector);

      expect(container.resolve(REFRESH_TOKEN_PROTECTOR_TOKEN)).toBe(protector);
      const sessions = container.resolve(SESSION_REPOSITORY_TOKEN);
      const saved = startSession({
        id: toSessionId("1".repeat(64)),
        characterId: toCharacterId(90000001),
        characterName: "Test Pilot",
        scopes: [],
        refreshToken: "plain-refresh-token",
        createdAt: new Date("2026-12-08T00:00:00Z"),
      });
      await sessions.put(saved);

      const raw = db.prepare("SELECT body FROM sessions WHERE id = ?").get(saved.id) as {
        body: string;
      };
      expect(JSON.parse(raw.body)).toMatchObject({ refreshToken: "wrapped:plain-refresh-token" });
      expect(await sessions.get(saved.id)).toEqual(saved);
    } finally {
      db.close();
    }
  });
});
