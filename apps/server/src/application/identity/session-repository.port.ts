import { createToken } from "../../di/token";
import type { Session, SessionId } from "@yomawari/domain/identity/session.entity";

/**
 * Where sessions are kept: by key only, so a cloud store can replace the local one (ADR 0009).
 * Asynchronous even where the local store is not, for the same reason.
 */
export interface SessionRepository {
  /**
   * The session saved under the id, or null. A store may drop a session once it has expired, so
   * the caller still checks the expiry (isSessionActive) on what it gets.
   */
  get(id: SessionId): Promise<Session | null>;
  /** Saves the session under its id, replacing one already there. */
  put(session: Session): Promise<void>;
  /** Removes the session. Removing one that is not there is not an error. */
  delete(id: SessionId): Promise<void>;
}

export const SESSION_REPOSITORY_TOKEN = createToken<SessionRepository>(
  "identity.SessionRepository",
);
