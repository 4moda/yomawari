import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  Session,
  SessionId,
  SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";

/** A stored session paired with its optimistic-concurrency version (starts at 1). */
export interface VersionedSession {
  readonly session: Session;
  readonly version: number;
}

/** Result of a conditional session update (`putIfVersion`). */
export type ConditionalPutResult =
  { readonly kind: "updated"; readonly version: number } | { readonly kind: "conflict" };

/**
 * Where sessions are kept: by key only, so a cloud store can replace the local one (ADR 0009,
 * ADR 0024). Asynchronous even where the local store is not, for the same reason.
 */
export interface SessionRepository {
  /** Reads session identity, grants and lifetime without decrypting or exposing its refresh token. */
  getMetadata(id: SessionId): Promise<SessionMetadata | null>;
  /**
   * The session saved under the id, or null. A store may drop a session once it has expired, so
   * the caller still checks the expiry (isSessionActive) on what it gets.
   */
  get(id: SessionId): Promise<Session | null>;
  /**
   * The session saved under the id together with its current storage version, or null.
   * Use with `putIfVersion` for compare-and-swap updates.
   */
  getVersioned(id: SessionId): Promise<VersionedSession | null>;
  /**
   * Saves the session under its id, starting at version 1 or replacing one already there
   * (advancing its version so stale conditional writes cannot succeed).
   */
  put(session: Session): Promise<void>;
  /**
   * Replaces the session only if it still exists at `expectedVersion`, advancing its version.
   * Leaves the store untouched and returns `{ kind: "conflict" }` when missing or version differs.
   */
  putIfVersion(session: Session, expectedVersion: number): Promise<ConditionalPutResult>;
  /** Removes the session. Removing one that is not there is not an error. */
  delete(id: SessionId): Promise<void>;
  /**
   * Atomically removes the session, returning a reader for only the removed row's refresh token.
   * The reader may fail separately; callers can close the session before attempting revocation.
   */
  takeForLogout(id: SessionId): Promise<(() => Promise<string | null>) | null>;
  /**
   * The ids of the sessions put for the character. Some may have ended already. A cloud session
   * put before the store kept this list is missing from it.
   */
  idsOf(characterId: CharacterId): Promise<readonly SessionId[]>;
  /** Removes that list, not the sessions. */
  forgetIds(characterId: CharacterId): Promise<void>;
}

export const SESSION_REPOSITORY_TOKEN = createToken<SessionRepository>(
  "identity.SessionRepository",
);
