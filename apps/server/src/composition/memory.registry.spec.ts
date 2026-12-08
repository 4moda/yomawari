import { describe, expect, it } from "vitest";
import { Container } from "../di/container";
import { SESSION_REPOSITORY_TOKEN } from "../identity/application/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "../identity/application/settings-repository.port";
import { ownerIdForCharacter } from "../identity/domain/owner-id.value";
import { startSession, toSessionId } from "../identity/domain/session.entity";
import { createSettings } from "../identity/domain/settings.entity";
import { MemorySessionRepository } from "../identity/infrastructure/session/memory-session.repository";
import { MemorySettingsRepository } from "../identity/infrastructure/settings/memory-settings.repository";
import { toCharacterId } from "../shared-kernel/character-id.value";
import { registerMemoryStorage } from "./memory.registry";

describe("registerMemoryStorage", () => {
  it("registers in-memory session and settings repositories as singletons", async () => {
    const container = new Container();
    registerMemoryStorage(container);

    const sessions = container.resolve(SESSION_REPOSITORY_TOKEN);
    const settings = container.resolve(SETTINGS_REPOSITORY_TOKEN);
    expect(sessions).toBeInstanceOf(MemorySessionRepository);
    expect(settings).toBeInstanceOf(MemorySettingsRepository);
    expect(container.resolve(SESSION_REPOSITORY_TOKEN)).toBe(sessions);
    expect(container.resolve(SETTINGS_REPOSITORY_TOKEN)).toBe(settings);

    const session = startSession({
      id: toSessionId("1".repeat(64)),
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
  });
});
