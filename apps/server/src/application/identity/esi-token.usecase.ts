import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/domain/shared-kernel/character-id.value";
import {
  createSession,
  isSessionActive,
  type SessionId,
} from "@yomawari/domain/identity/session.entity";
import {
  EVE_SSO_TOKEN,
  SsoInvalidGrantError,
  type EveSso,
  type SsoRefreshedToken,
} from "./eve-sso.port";
import { SESSION_REPOSITORY_TOKEN, type SessionRepository } from "./session-repository.port";

/** Refresh an access token once less than 60 seconds of its lifetime remains. */
export const ACCESS_TOKEN_REFRESH_MARGIN_MS = 60_000;

/** A fresh ESI access token for a logged-in session, with its character and granted scopes. */
export interface EsiAccessToken {
  readonly accessToken: string;
  readonly scopes: readonly string[];
  readonly characterId: CharacterId;
}

interface CachedAccessToken extends EsiAccessToken {
  readonly expiresAt: Date;
}

/**
 * Provides valid ESI access tokens for active sessions, caching them in memory and serializing
 * refreshes per session so CCP's refresh-token rotation cannot race (ADR 0010).
 */
@injectable()
export class EsiTokenUseCase {
  private readonly cache = new Map<SessionId, CachedAccessToken>();
  private readonly inFlight = new Map<SessionId, Promise<EsiAccessToken | null>>();
  /** Bumped by `evict` while a refresh is in flight so a stale refresh never repopulates state. */
  private readonly evictedGeneration = new Map<SessionId, number>();

  constructor(
    @inject(SESSION_REPOSITORY_TOKEN) private readonly sessions: SessionRepository,
    @inject(EVE_SSO_TOKEN) private readonly sso: EveSso | null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Returns a cached access token if at least ACCESS_TOKEN_REFRESH_MARGIN_MS remains, otherwise
   * refreshes it via EVE SSO (serialized per session) and saves rotated refresh tokens or updated
   * scopes back to the session repository. Returns `null` when SSO is unavailable or the session
   * is missing, expired (deleting it), or has no refresh token. A refresh token CCP no longer
   * accepts is removed from the session (so it is never retried) and also gives `null`; other
   * refresh failures reject.
   */
  getAccessToken(sessionId: SessionId): Promise<EsiAccessToken | null> {
    const cached = this.cache.get(sessionId);
    if (
      cached !== undefined &&
      cached.expiresAt.getTime() - this.now().getTime() >= ACCESS_TOKEN_REFRESH_MARGIN_MS
    ) {
      return Promise.resolve({
        accessToken: cached.accessToken,
        scopes: cached.scopes,
        characterId: cached.characterId,
      });
    }

    const pending = this.inFlight.get(sessionId);
    if (pending !== undefined) return pending;

    const promise = this.refreshForSession(sessionId).finally(() => {
      if (this.inFlight.get(sessionId) === promise) {
        this.inFlight.delete(sessionId);
        this.evictedGeneration.delete(sessionId);
      }
    });
    this.inFlight.set(sessionId, promise);
    return promise;
  }

  /** Drops any cached access token for the session (e.g. on logout). */
  evict(sessionId: SessionId): void {
    this.cache.delete(sessionId);
    if (this.inFlight.has(sessionId)) {
      this.evictedGeneration.set(sessionId, (this.evictedGeneration.get(sessionId) ?? 0) + 1);
    }
  }

  private async refreshForSession(sessionId: SessionId): Promise<EsiAccessToken | null> {
    const generation = this.evictedGeneration.get(sessionId) ?? 0;
    if (this.sso === null) {
      this.cache.delete(sessionId);
      return null;
    }

    const session = await this.sessions.get(sessionId);
    if (session === null) {
      this.cache.delete(sessionId);
      return null;
    }
    if (!isSessionActive(session, this.now())) {
      this.cache.delete(sessionId);
      await this.sessions.delete(sessionId);
      return null;
    }
    if (session.refreshToken === null) {
      this.cache.delete(sessionId);
      return null;
    }

    let refreshed: SsoRefreshedToken;
    try {
      refreshed = await this.sso.refresh(session.refreshToken);
    } catch (error) {
      if (!(error instanceof SsoInvalidGrantError)) throw error;
      // Never log tokens; the message holds only CCP's status and error code.
      console.warn(
        `Dropping the refresh token of character ${String(session.characterId)}: ${error.message}`,
      );
      await this.dropRefreshToken(sessionId, session.refreshToken, generation);
      return null;
    }
    if ((this.evictedGeneration.get(sessionId) ?? 0) !== generation) return null;
    if (refreshed.characterId !== session.characterId) {
      this.cache.delete(sessionId);
      throw new Error(
        `Refreshed token character ${String(refreshed.characterId)} does not match session character ${String(session.characterId)}`,
      );
    }

    // Re-check the repository so a session deleted during sso.refresh (e.g. concurrent logout)
    // is never resurrected by a late write-back.
    const current = await this.sessions.get(sessionId);
    if (
      current === null ||
      !isSessionActive(current, this.now()) ||
      current.characterId !== session.characterId ||
      (this.evictedGeneration.get(sessionId) ?? 0) !== generation
    ) {
      this.cache.delete(sessionId);
      return null;
    }

    const nextRefreshToken = refreshed.refreshToken ?? current.refreshToken;
    const scopesChanged = !sameScopes(current.scopes, refreshed.scopes);
    if (nextRefreshToken !== current.refreshToken || scopesChanged) {
      const updated = createSession({
        ...current,
        refreshToken: nextRefreshToken,
        scopes: refreshed.scopes,
      });
      await this.sessions.put(updated);
      if ((this.evictedGeneration.get(sessionId) ?? 0) !== generation) {
        this.cache.delete(sessionId);
        await this.sessions.delete(sessionId);
        return null;
      }
    }

    const scopes = Object.freeze([...refreshed.scopes]);
    // Never cache an access token past the session's own expiry.
    const effectiveExpiresAt = new Date(
      Math.min(refreshed.expiresAt.getTime(), current.expiresAt.getTime()),
    );
    const token: EsiAccessToken = {
      accessToken: refreshed.accessToken,
      scopes,
      characterId: current.characterId,
    };
    this.cache.set(sessionId, { ...token, expiresAt: effectiveExpiresAt });
    return token;
  }

  /** Removes a dead refresh token, unless the session was logged out or changed meanwhile. */
  private async dropRefreshToken(
    sessionId: SessionId,
    deadToken: string,
    generation: number,
  ): Promise<void> {
    this.cache.delete(sessionId);
    const current = await this.sessions.get(sessionId);
    if (current?.refreshToken !== deadToken) return;
    if ((this.evictedGeneration.get(sessionId) ?? 0) !== generation) return;
    await this.sessions.put(createSession({ ...current, refreshToken: null }));
    if ((this.evictedGeneration.get(sessionId) ?? 0) !== generation) {
      await this.sessions.delete(sessionId);
    }
  }
}

function sameScopes(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((scope, index) => scope === b[index]);
}

export const ESI_TOKEN_USECASE_TOKEN = createToken<EsiTokenUseCase>("identity.EsiTokenUseCase");
