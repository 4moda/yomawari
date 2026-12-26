import { log } from "../../utils/logger";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  isSessionActive,
  type SessionMetadata,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import { ESI_TOKEN_USECASE_TOKEN, type EsiTokenUseCase } from "./esi-token.usecase";
import { EVE_SSO_TOKEN, SsoInvalidGrantError, type EveSso } from "./eve-sso.port";
import {
  LINKED_SESSION_REPOSITORY_TOKEN,
  type LinkedSessionRepository,
} from "./linked-session-repository.port";
import { SESSION_REPOSITORY_TOKEN, type SessionRepository } from "./session-repository.port";
import { SESSION_SECRETS_TOKEN, type SessionSecrets } from "./session-secrets.port";

/** Reading and ending the session of a browser, by the secret in its session cookie. */
@injectable()
export class SessionUseCase {
  /** `sso` is null when EVE SSO is not configured; then logout cannot revoke. */
  constructor(
    @inject(SESSION_REPOSITORY_TOKEN) private readonly sessions: SessionRepository,
    @inject(SESSION_SECRETS_TOKEN) private readonly secrets: SessionSecrets,
    @inject(EVE_SSO_TOKEN) private readonly sso: EveSso | null,
    @inject(ESI_TOKEN_USECASE_TOKEN)
    private readonly esiTokens: Pick<EsiTokenUseCase, "evict"> | null = null,
    @inject(LINKED_SESSION_REPOSITORY_TOKEN)
    private readonly links: Pick<LinkedSessionRepository, "get" | "delete"> | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The active session, or null. An expired session is deleted (the caller clears the cookie). */
  async current(secret: string | null): Promise<SessionMetadata | null> {
    if (secret === null) return null;
    return this.currentById(this.secrets.idOf(secret));
  }

  async currentById(id: SessionId): Promise<SessionMetadata | null> {
    const session = await this.sessions.getMetadata(id);
    if (session === null) return null;
    if (!isSessionActive(session, this.now())) {
      this.esiTokens?.evict(id);
      await this.sessions.delete(id);
      return null;
    }
    return session;
  }

  /**
   * Deletes the session and revokes its refresh token at CCP, if it has one, and then does the
   * same for the characters added to it (ADR 0034). The revocation is best effort: a failure is
   * logged and the logout still counts.
   */
  async logOut(
    secret: string | null,
    onEnd?: (id: SessionId) => void,
    afterRemoved?: (id: SessionId) => Promise<void>,
  ): Promise<void> {
    if (secret !== null) await this.logOutById(this.secrets.idOf(secret), onEnd, afterRemoved);
  }

  async logOutById(
    id: SessionId,
    onEnd?: (id: SessionId) => void,
    afterRemoved?: (id: SessionId) => Promise<void>,
  ): Promise<void> {
    await this.end(id, onEnd, afterRemoved);
    if (this.links === null) return;
    try {
      const linked = await this.links.get(id);
      if (linked.length === 0) return;
      await Promise.all(linked.map(({ sessionId }) => this.end(sessionId)));
      await this.links.delete(id);
    } catch {
      // No browser can reach them any more, and they expire like any session.
      log.warn({ event: "linked_sessions_end_failed" });
    }
  }

  private async end(
    id: SessionId,
    onEnd?: (id: SessionId) => void,
    afterRemoved?: (id: SessionId) => Promise<void>,
  ): Promise<void> {
    const sso = this.sso;
    let readRefreshToken: (() => Promise<string | null>) | null = null;
    if (sso === null) await this.sessions.delete(id);
    else readRefreshToken = await this.sessions.takeForLogout(id);
    this.esiTokens?.evict(id);
    onEnd?.(id);
    if (readRefreshToken === null || sso === null) return;
    if (afterRemoved) {
      try {
        await afterRemoved(id);
      } catch {
        log.warn({ event: "session_cleanup_failed" });
      }
    }
    let refreshToken: string | null;
    try {
      refreshToken = await readRefreshToken();
    } catch {
      log.warn({ event: "sso_token_revoke_failed", reason: "token_unavailable" });
      return;
    }
    if (refreshToken === null) return;
    try {
      await sso.revoke(refreshToken);
    } catch (error) {
      // Never log raw error objects/messages or tokens; only a fixed reason code.
      const reason = error instanceof SsoInvalidGrantError ? "invalid_grant" : "revoke_failed";
      log.warn({ event: "sso_token_revoke_failed", reason });
    }
  }
}

export const SESSION_USECASE_TOKEN = createToken<SessionUseCase>("identity.SessionUseCase");
