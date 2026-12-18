import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  isSessionActive,
  type Session,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
import { ESI_TOKEN_USECASE_TOKEN, type EsiTokenUseCase } from "./esi-token.usecase";
import { EVE_SSO_TOKEN, SsoInvalidGrantError, type EveSso } from "./eve-sso.port";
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
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The active session, or null. An expired session is deleted (the caller clears the cookie). */
  async current(secret: string | null): Promise<Session | null> {
    if (secret === null) return null;
    return this.currentById(this.secrets.idOf(secret));
  }

  async currentById(id: SessionId): Promise<Session | null> {
    const session = await this.sessions.get(id);
    if (session === null) return null;
    if (!isSessionActive(session, this.now())) {
      this.esiTokens?.evict(id);
      await this.sessions.delete(id);
      return null;
    }
    return session;
  }

  /**
   * Deletes the session and revokes its refresh token at CCP, if it has one. The revocation is
   * best effort: a failure is logged and the logout still counts.
   */
  async logOut(secret: string | null, onEnd?: (id: SessionId) => void): Promise<void> {
    if (secret === null) return;
    const id = this.secrets.idOf(secret);
    this.esiTokens?.evict(id);
    const session = await this.sessions.get(id);
    await this.sessions.delete(id);
    onEnd?.(id);
    const refreshToken = session?.refreshToken ?? null;
    if (refreshToken === null || this.sso === null) return;
    try {
      await this.sso.revoke(refreshToken);
    } catch (error) {
      // Never log raw error objects/messages or tokens; only a fixed reason code.
      const reason = error instanceof SsoInvalidGrantError ? "invalid_grant" : "revoke_failed";
      console.warn(
        `EVE SSO refresh token revocation failed (event=sso_token_revoke_failed, reason=${reason})`,
      );
    }
  }
}

export const SESSION_USECASE_TOKEN = createToken<SessionUseCase>("identity.SessionUseCase");
