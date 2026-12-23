import { injectable } from "../../../di/injectable";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type {
  ConditionalPutResult,
  SessionRepository,
  VersionedSession,
} from "../../../application/identity/session-repository.port";
import {
  createSessionMetadata,
  type Session,
  type SessionId,
  type SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";

/** Sessions in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<SessionId, VersionedSession>();

  getMetadata(id: SessionId): Promise<SessionMetadata | null> {
    const found = this.sessions.get(id);
    return Promise.resolve(found ? createSessionMetadata(found.session) : null);
  }

  get(id: SessionId): Promise<Session | null> {
    return Promise.resolve(this.sessions.get(id)?.session ?? null);
  }

  getVersioned(id: SessionId): Promise<VersionedSession | null> {
    return Promise.resolve(this.sessions.get(id) ?? null);
  }

  put(session: Session): Promise<void> {
    const existing = this.sessions.get(session.id);
    const version = existing === undefined ? 1 : existing.version + 1;
    this.sessions.set(session.id, { session, version });
    return Promise.resolve();
  }

  putIfVersion(session: Session, expectedVersion: number): Promise<ConditionalPutResult> {
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      return Promise.resolve({ kind: "conflict" });
    }
    const existing = this.sessions.get(session.id);
    if (existing === undefined || existing.version !== expectedVersion) {
      return Promise.resolve({ kind: "conflict" });
    }
    const version = existing.version + 1;
    this.sessions.set(session.id, { session, version });
    return Promise.resolve({ kind: "updated", version });
  }

  delete(id: SessionId): Promise<void> {
    this.sessions.delete(id);
    return Promise.resolve();
  }

  takeForLogout(id: SessionId): Promise<(() => Promise<string | null>) | null> {
    const found = this.sessions.get(id);
    this.sessions.delete(id);
    return Promise.resolve(found ? () => Promise.resolve(found.session.refreshToken) : null);
  }

  idsOf(characterId: CharacterId): Promise<readonly SessionId[]> {
    const found = [...this.sessions.values()].map(({ session }) => session);
    return Promise.resolve(
      found.filter((session) => session.characterId === characterId).map(({ id }) => id),
    );
  }

  /** The list is read from the sessions themselves. */
  forgetIds(): Promise<void> {
    return Promise.resolve();
  }
}
