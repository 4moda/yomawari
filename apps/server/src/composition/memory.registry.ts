import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../cartography/application/jump-bridge-set-repository.port";
import { MemoryJumpBridgeSetRepository } from "../cartography/infrastructure/jump-bridge/memory-jump-bridge-set.repository";
import type { Container } from "../di/container";
import { SESSION_REPOSITORY_TOKEN } from "../identity/application/session-repository.port";
import { SETTINGS_REPOSITORY_TOKEN } from "../identity/application/settings-repository.port";
import { MemorySessionRepository } from "../identity/infrastructure/session/memory-session.repository";
import { MemorySettingsRepository } from "../identity/infrastructure/settings/memory-settings.repository";

/** Registers in-memory storage repositories (for tests without SQLite). */
export function registerMemoryStorage(container: Container): void {
  container.register(SESSION_REPOSITORY_TOKEN, { useClass: MemorySessionRepository });
  container.register(SETTINGS_REPOSITORY_TOKEN, { useClass: MemorySettingsRepository });
  container.register(JUMP_BRIDGE_SET_REPOSITORY_TOKEN, {
    useClass: MemoryJumpBridgeSetRepository,
  });
}
