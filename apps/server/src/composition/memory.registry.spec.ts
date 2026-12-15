import { describe, expect, it } from "vitest";
import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../application/cartography/jump-bridge-set-repository.port";
import { restoreJumpBridgeSet } from "@yomawari/domain/cartography/jump-bridge-set.entity";
import { MemoryJumpBridgeSetRepository } from "../infrastructure/cartography/jump-bridge/memory-jump-bridge-set.repository";
import { Container } from "../di/container";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "../application/identity/settings-repository.port";
import { ownerIdForCharacter } from "@yomawari/domain/shared-kernel/owner-id.value";
import { startSession, toSessionId } from "@yomawari/domain/identity/session.entity";
import { createSettings } from "@yomawari/domain/identity/settings.entity";
import { MemorySessionRepository } from "../infrastructure/identity/session/memory-session.repository";
import { MemorySettingsRepository } from "../infrastructure/identity/settings/memory-settings.repository";
import { toCharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import { SYSTEM_KILL_LIST_REPOSITORY_TOKEN } from "../application/activity/system-kill-list-repository.port";
import { MemorySystemKillListRepository } from "../infrastructure/activity/memory-system-kill-list.repository";
import { registerMemoryStorage } from "./memory.registry";

describe("registerMemoryStorage", () => {
  it("registers in-memory session and settings repositories as singletons", async () => {
    const container = new Container();
    registerMemoryStorage(container);

    const sessions = container.resolve(SESSION_REPOSITORY_TOKEN);
    const settings = container.resolve(SETTINGS_REPOSITORY_TOKEN);
    const jumpBridges = container.resolve(JUMP_BRIDGE_SET_REPOSITORY_TOKEN);
    expect(sessions).toBeInstanceOf(MemorySessionRepository);
    expect(settings).toBeInstanceOf(MemorySettingsRepository);
    expect(jumpBridges).toBeInstanceOf(MemoryJumpBridgeSetRepository);
    expect(container.resolve(SYSTEM_KILL_LIST_REPOSITORY_TOKEN)).toBeInstanceOf(
      MemorySystemKillListRepository,
    );
    expect(container.resolve(SESSION_REPOSITORY_TOKEN)).toBe(sessions);
    expect(container.resolve(SETTINGS_REPOSITORY_TOKEN)).toBe(settings);
    expect(container.resolve(JUMP_BRIDGE_SET_REPOSITORY_TOKEN)).toBe(jumpBridges);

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
      reportMinutes: 10,
      alertJumps: 5,
      alertSound: true,
    });
    await settings.put(saved);
    expect(await settings.get(ownerId)).toEqual(saved);

    const bridgeSet = restoreJumpBridgeSet(ownerId, [{ from: 30000142, to: 30004759 }]);
    await jumpBridges.put(bridgeSet);
    expect(await jumpBridges.get(ownerId)).toEqual(bridgeSet);
  });
});
