import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../application/cartography/jump-bridge-set-repository.port";
import { MemoryJumpBridgeSetRepository } from "../infrastructure/cartography/jump-bridge/memory-jump-bridge-set.repository";
import type { Container } from "../di/container";
import { SYSTEM_KILL_LIST_REPOSITORY_TOKEN } from "../application/activity/system-kill-list-repository.port";
import { MemorySystemKillListRepository } from "../infrastructure/activity/memory-system-kill-list.repository";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "../application/identity/settings-repository.port";
import { MemorySessionRepository } from "../infrastructure/identity/session/memory-session.repository";
import { MemorySettingsRepository } from "../infrastructure/identity/settings/memory-settings.repository";

/** Registers in-memory storage repositories (for tests without SQLite). */
export function registerMemoryStorage(container: Container): void {
  container.register(SESSION_REPOSITORY_TOKEN, { useClass: MemorySessionRepository });
  container.register(SETTINGS_REPOSITORY_TOKEN, { useClass: MemorySettingsRepository });
  container.register(JUMP_BRIDGE_SET_REPOSITORY_TOKEN, {
    useClass: MemoryJumpBridgeSetRepository,
  });
  container.register(SYSTEM_KILL_LIST_REPOSITORY_TOKEN, {
    useClass: MemorySystemKillListRepository,
  });
}
