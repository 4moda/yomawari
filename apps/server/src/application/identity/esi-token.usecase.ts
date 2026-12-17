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
import {
  SESSION_REPOSITORY_TOKEN,
  type SessionRepository,
  type VersionedSession,
} from "./session-repository.port";

/** Refresh an access token once less than 60 seconds of its lifetime remains. */
export const ACCESS_TOKEN_REFRESH_MARGIN_MS = 60_000;

/** Bound retries on `invalid_grant` when a concurrent instance rotated the refresh token. */
const MAX_INVALID_GRANT_RETRIES = 1;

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

    let stored = await this.sessions.getVersioned(sessionId);

    for (let attempt = 0; attempt <= MAX_INVALID_GRANT_RETRIES; attempt += 1) {
      if (stored === null) {
        this.cache.delete(sessionId);
        return null;
      }
      const { session, version } = stored;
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
        const recovery = await this.handleInvalidGrant(
          sessionId,
          session.refreshToken,
          session.characterId,
          generation,
          error,
          attempt < MAX_INVALID_GRANT_RETRIES,
        );
        if (recovery !== null) {
          stored = recovery;
          continue;
        }
        return null;
      }

      if (this.wasEvicted(sessionId, generation)) {
        this.cache.delete(sessionId);
        return null;
      }
      if (refreshed.characterId !== session.characterId) {
        this.cache.delete(sessionId);
        throw new Error(
          `Refreshed token character ${String(refreshed.characterId)} does not match session character ${String(session.characterId)}`,
        );
      }

      const nextRefreshToken = refreshed.refreshToken ?? session.refreshToken;
      const scopesChanged = !sameScopes(session.scopes, refreshed.scopes);
      let effectiveExpiresAtMs = session.expiresAt.getTime();

      if (nextRefreshToken !== session.refreshToken || scopesChanged) {
        if (!isSessionActive(session, this.now())) {
          this.cache.delete(sessionId);
          return null;
        }
        const updated = createSession({
          ...session,
          refreshToken: nextRefreshToken,
          scopes: refreshed.scopes,
        });
        const write = await this.sessions.putIfVersion(updated, version);
        if (this.wasEvicted(sessionId, generation)) {
          this.cache.delete(sessionId);
          if (write.kind === "updated") await this.sessions.delete(sessionId);
          return null;
        }
        if (write.kind === "conflict") {
          // Another writer deleted, revoked, or rotated the session while we refreshed.
          // Re-read without overwriting newer state: return null if ended/revoked, or return our
          // fresh access token if the session is still active with a rotated token.
          const latest = await this.sessions.getVersioned(sessionId);
          if (
            latest === null ||
            !isSessionActive(latest.session, this.now()) ||
            latest.session.characterId !== session.characterId ||
            latest.session.refreshToken === null ||
            this.wasEvicted(sessionId, generation)
          ) {
            this.cache.delete(sessionId);
            return null;
          }
          effectiveExpiresAtMs = latest.session.expiresAt.getTime();
        }
      } else {
        // No write needed, but re-check the repository so a session deleted or revoked during
        // sso.refresh is never cached or returned.
        const latest = await this.sessions.getVersioned(sessionId);
        if (
          latest === null ||
          !isSessionActive(latest.session, this.now()) ||
          latest.session.characterId !== session.characterId ||
          latest.session.refreshToken === null ||
          this.wasEvicted(sessionId, generation)
        ) {
          this.cache.delete(sessionId);
          return null;
        }
        effectiveExpiresAtMs = latest.session.expiresAt.getTime();
      }

      const scopes = Object.freeze([...refreshed.scopes]);
      // Never cache an access token past the session's own expiry.
      const effectiveExpiresAt = new Date(
        Math.min(refreshed.expiresAt.getTime(), effectiveExpiresAtMs),
      );
      const token: EsiAccessToken = {
        accessToken: refreshed.accessToken,
        scopes,
        characterId: session.characterId,
      };
      this.cache.set(sessionId, { ...token, expiresAt: effectiveExpiresAt });
      return token;
    }

    return null;
  }

  /**
   * Handles CCP's `invalid_grant` (ADR 0024): re-reads the session first so a concurrent token
   * rotation is retried instead of dropped, and conditionally clears `refreshToken` only when the
   * same dead token is still stored at the observed version.
   */
  private async handleInvalidGrant(
    sessionId: SessionId,
    deadToken: string,
    characterId: CharacterId,
    generation: number,
    error: SsoInvalidGrantError,
    canRetry: boolean,
  ): Promise<VersionedSession | null> {
    this.cache.delete(sessionId);
    if (this.wasEvicted(sessionId, generation)) return null;

    const latest = await this.sessions.getVersioned(sessionId);
    if (
      latest === null ||
      !isSessionActive(latest.session, this.now()) ||
      latest.session.characterId !== characterId ||
      this.wasEvicted(sessionId, generation)
    ) {
      return null;
    }
    if (latest.session.refreshToken === null) return null;
    if (latest.session.refreshToken !== deadToken) {
      return canRetry ? latest : null;
    }

    // Never log tokens; the message holds only CCP's status and error code.
    console.warn(
      `Dropping the refresh token of character ${String(characterId)}: ${error.message}`,
    );
    const write = await this.sessions.putIfVersion(
      createSession({ ...latest.session, refreshToken: null }),
      latest.version,
    );
    if (this.wasEvicted(sessionId, generation)) {
      if (write.kind === "updated") await this.sessions.delete(sessionId);
      return null;
    }
    if (write.kind === "conflict" && canRetry) {
      const afterConflict = await this.sessions.getVersioned(sessionId);
      if (
        afterConflict !== null &&
        isSessionActive(afterConflict.session, this.now()) &&
        afterConflict.session.characterId === characterId &&
        afterConflict.session.refreshToken !== null &&
        afterConflict.session.refreshToken !== deadToken &&
        !this.wasEvicted(sessionId, generation)
      ) {
        return afterConflict;
      }
    }
    return null;
  }

  private wasEvicted(sessionId: SessionId, generation: number): boolean {
    return (this.evictedGeneration.get(sessionId) ?? 0) !== generation;
  }
}

function sameScopes(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((scope, index) => scope === b[index]);
}

export const ESI_TOKEN_USECASE_TOKEN = createToken<EsiTokenUseCase>("identity.EsiTokenUseCase");
