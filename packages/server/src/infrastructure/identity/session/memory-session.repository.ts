import { injectable } from "../../../di/injectable";
import type {
  ConditionalPutResult,
  SessionRepository,
  VersionedSession,
} from "../../../application/identity/session-repository.port";
import type { Session, SessionId } from "@yomawari/shared/domain/identity/session.entity";

/** Sessions in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<SessionId, VersionedSession>();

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
}
