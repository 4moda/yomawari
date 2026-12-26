import { JUMP_BRIDGE_SET_REPOSITORY_TOKEN } from "../application/cartography/jump-bridge-set-repository.port";
import { MemoryJumpBridgeSetRepository } from "../infrastructure/cartography/jump-bridge/memory-jump-bridge-set.repository";
import type { Container } from "../di/container";
import { LINKED_SESSION_REPOSITORY_TOKEN } from "../application/identity/linked-session-repository.port";
import { MemoryLinkedSessionRepository } from "../infrastructure/identity/session/memory-linked-session.repository";
import { SESSION_REPOSITORY_TOKEN } from "../application/identity/session-repository.port";
import { CHARACTER_OWNER_REPOSITORY_TOKEN } from "../application/identity/character-owner-repository.port";
import { OWNED_DATA_LIFETIME_TOKEN } from "../application/identity/owned-data-lifetime.port";
import { TERMS_ACCEPTANCE_REPOSITORY_TOKEN } from "../application/identity/terms-acceptance-repository.port";
import { MemoryTermsAcceptanceRepository } from "../infrastructure/identity/terms/memory-terms-acceptance.repository";
import { SETTINGS_REPOSITORY_TOKEN } from "../application/identity/settings-repository.port";
import { MemorySessionRepository } from "../infrastructure/identity/session/memory-session.repository";
import { MemorySettingsRepository } from "../infrastructure/identity/settings/memory-settings.repository";

/** Registers in-memory storage repositories (for tests without SQLite). */
export function registerMemoryStorage(container: Container): void {
  container.register(SESSION_REPOSITORY_TOKEN, { useClass: MemorySessionRepository });
  container.register(LINKED_SESSION_REPOSITORY_TOKEN, { useClass: MemoryLinkedSessionRepository });
  container.register(SETTINGS_REPOSITORY_TOKEN, { useClass: MemorySettingsRepository });
  container.register(OWNED_DATA_LIFETIME_TOKEN, { useValue: null });
  container.register(CHARACTER_OWNER_REPOSITORY_TOKEN, { useValue: null });
  container.register(TERMS_ACCEPTANCE_REPOSITORY_TOKEN, {
    useClass: MemoryTermsAcceptanceRepository,
  });
  container.register(JUMP_BRIDGE_SET_REPOSITORY_TOKEN, {
    useClass: MemoryJumpBridgeSetRepository,
  });
}
