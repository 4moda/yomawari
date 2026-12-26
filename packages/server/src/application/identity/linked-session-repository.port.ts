import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { createToken } from "../../di/token";

/** A character added to a browser: its own session, and its name for when that has ended. */
export interface LinkedSession {
  readonly sessionId: SessionId;
  readonly characterId: CharacterId;
  readonly characterName: string;
}

/**
 * The characters added to a main session (ADR 0034). Kept apart from the session itself, so that
 * changing the list never competes with storing a rotated refresh token.
 */
export interface LinkedSessionRepository {
  /** In the order they were added; empty when there are none. */
  get(mainId: SessionId): Promise<readonly LinkedSession[]>;
  /** Replaces the list. The store may drop it from `expiresAt` on. */
  put(mainId: SessionId, linked: readonly LinkedSession[], expiresAt: Date): Promise<void>;
  /** Removes the list, not the sessions in it. */
  delete(mainId: SessionId): Promise<void>;
}

export const LINKED_SESSION_REPOSITORY_TOKEN = createToken<LinkedSessionRepository>(
  "identity.LinkedSessionRepository",
);
