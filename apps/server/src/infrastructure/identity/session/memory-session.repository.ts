import { injectable } from "../../../di/injectable";
import type { SessionRepository } from "../../../application/identity/session-repository.port";
import type { Session, SessionId } from "@yomawari/domain/identity/session.entity";

/** Sessions in a Map: for specs, and the reference the SQLite store must behave like. */
@injectable()
export class MemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<SessionId, Session>();

  get(id: SessionId): Promise<Session | null> {
    return Promise.resolve(this.sessions.get(id) ?? null);
  }

  put(session: Session): Promise<void> {
    this.sessions.set(session.id, session);
    return Promise.resolve();
  }

  delete(id: SessionId): Promise<void> {
    this.sessions.delete(id);
    return Promise.resolve();
  }
}
