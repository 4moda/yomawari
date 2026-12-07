import { isSessionActive, type Session } from "../domain/session.entity";
import type { EveSso } from "./eve-sso.port";
import { sessionIdOf } from "./login.usecase";
import type { SessionRepository } from "./session-repository.port";

/** Reading and ending the session of a browser, by the secret in its session cookie. */
export class SessionUseCase {
  /** `sso` is null when EVE SSO is not configured; then logout cannot revoke. */
  constructor(
    private readonly sessions: SessionRepository,
    private readonly sso: EveSso | null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The active session, or null. An expired session is deleted (the caller clears the cookie). */
  async current(secret: string | null): Promise<Session | null> {
    if (secret === null) return null;
    const id = sessionIdOf(secret);
    const session = await this.sessions.get(id);
    if (session === null) return null;
    if (!isSessionActive(session, this.now())) {
      await this.sessions.delete(id);
      return null;
    }
    return session;
  }

  /**
   * Deletes the session and revokes its refresh token at CCP. The revocation is best effort: a
   * failure is logged and the logout still counts.
   */
  async logOut(secret: string | null): Promise<void> {
    if (secret === null) return;
    const id = sessionIdOf(secret);
    const session = await this.sessions.get(id);
    await this.sessions.delete(id);
    if (session === null || this.sso === null) return;
    try {
      await this.sso.revoke(session.refreshToken);
    } catch (error) {
      console.warn("Could not revoke the refresh token at EVE SSO:", error);
    }
  }
}
