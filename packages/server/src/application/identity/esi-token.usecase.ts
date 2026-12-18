import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  createSession,
  isSessionActive,
  type SessionId,
} from "@yomawari/shared/domain/identity/session.entity";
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

/** Maximum number of access tokens retained per instance. */
export const MAX_CACHED_ACCESS_TOKENS = 256;

/** Bound retries on `invalid_grant` when a concurrent instance rotated the refresh token. */
const MAX_INVALID_GRANT_RETRIES = 1;

/** Maximum number of rejected-refresh markers kept in memory per instance. */
export const MAX_REJECTED_REFRESH_MARKERS = 256;

/** A fresh ESI access token for a logged-in session, with its character and granted scopes. */
export interface EsiAccessToken {
  readonly accessToken: string;
  readonly scopes: readonly string[];
  readonly characterId: CharacterId;
}

interface CachedAccessToken extends EsiAccessToken {
  readonly expiresAtMs: number;
}

/** Non-secret metadata for a session version whose refresh token CCP rejected. */
interface RejectedRefreshVersion {
  readonly version: number;
  readonly expiresAtMs: number;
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
  /**
   * Non-secret rejection metadata (storage version and session expiry) for sessions whose refresh
   * token CCP rejected with `invalid_grant` on this instance while still present in the repository.
   * Stops repeated CCP calls for the same dead version without destructively clearing the
   * repository row (which could strand an in-flight rotation from another instance) and without
   * holding raw credentials in memory. Bounded to `MAX_REJECTED_REFRESH_MARKERS` entries with
   * expired entries pruned; an evicted marker or a newer storage version may recheck CCP once.
   */
  private readonly rejectedRefreshVersions = new Map<SessionId, RejectedRefreshVersion>();

  constructor(
    @inject(SESSION_REPOSITORY_TOKEN) private readonly sessions: SessionRepository,
    @inject(EVE_SSO_TOKEN) private readonly sso: EveSso | null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Returns a cached access token if at least ACCESS_TOKEN_REFRESH_MARGIN_MS remains, otherwise
   * refreshes it via EVE SSO (serialized per session) and saves rotated refresh tokens or updated
   * scopes back to the session repository with compare-and-swap. Returns `null` when SSO is
   * unavailable or the session is missing, expired (deleting it), or has no refresh token. On
   * `invalid_grant`, re-reads the session to retry a concurrently rotated token at most once; if
   * the same token is still stored, records its non-secret storage version and expiry in a bounded
   * in-memory map (pruning expired entries) without clearing the repository row and returns `null`.
   * An evicted marker or a newer storage version may recheck CCP once. Other refresh failures
   * reject.
   */
  getAccessToken(sessionId: SessionId): Promise<EsiAccessToken | null> {
    this.pruneUnusableAccessTokens(this.now().getTime());
    const cached = this.cache.get(sessionId);
    if (cached !== undefined) {
      // Map iteration is oldest first; promote a hit without changing its expiry.
      this.cache.delete(sessionId);
      this.cache.set(sessionId, cached);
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
    this.rejectedRefreshVersions.delete(sessionId);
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
        this.rejectedRefreshVersions.delete(sessionId);
        return null;
      }
      const { session, version } = stored;
      if (!isSessionActive(session, this.now())) {
        this.cache.delete(sessionId);
        this.rejectedRefreshVersions.delete(sessionId);
        await this.sessions.delete(sessionId);
        return null;
      }
      if (session.refreshToken === null) {
        this.cache.delete(sessionId);
        this.rejectedRefreshVersions.delete(sessionId);
        return null;
      }
      const rejected = this.rejectedRefreshVersions.get(sessionId);
      if (rejected !== undefined) {
        if (
          rejected.version === version &&
          rejected.expiresAtMs === session.expiresAt.getTime() &&
          this.now().getTime() < rejected.expiresAtMs
        ) {
          // Refresh recency so actively revisited sessions stay ahead of idle ones.
          this.rejectedRefreshVersions.delete(sessionId);
          this.rejectedRefreshVersions.set(sessionId, rejected);
          this.cache.delete(sessionId);
          return null;
        }
        // Session version/expiry changed or marker expired; allow rechecking upstream.
        this.rejectedRefreshVersions.delete(sessionId);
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
          // Re-read without overwriting newer state: return null if ended, revoked, or if our
          // unpersisted token carries scopes wider than the latest stored session.
          const latest = await this.sessions.getVersioned(sessionId);
          if (
            !this.isLatestCompatible(
              latest,
              sessionId,
              session.characterId,
              refreshed.scopes,
              generation,
            )
          ) {
            this.cache.delete(sessionId);
            return null;
          }
          effectiveExpiresAtMs = latest.session.expiresAt.getTime();
        }
      } else {
        // No write needed, but re-check the repository so a session deleted, revoked, or narrowed
        // in scope during sso.refresh is never cached or returned with stale grants.
        const latest = await this.sessions.getVersioned(sessionId);
        if (
          !this.isLatestCompatible(
            latest,
            sessionId,
            session.characterId,
            refreshed.scopes,
            generation,
          )
        ) {
          this.cache.delete(sessionId);
          return null;
        }
        effectiveExpiresAtMs = latest.session.expiresAt.getTime();
      }

      const scopes = Object.freeze([...refreshed.scopes]);
      // Never cache an access token past the session's own expiry.
      const expiresAtMs = Math.min(refreshed.expiresAt.getTime(), effectiveExpiresAtMs);
      const token: EsiAccessToken = {
        accessToken: refreshed.accessToken,
        scopes,
        characterId: session.characterId,
      };
      this.rememberAccessToken(sessionId, { ...token, expiresAtMs });
      return token;
    }

    return null;
  }

  private rememberAccessToken(sessionId: SessionId, token: CachedAccessToken): void {
    const nowMs = this.now().getTime();
    this.pruneUnusableAccessTokens(nowMs);
    if (!this.isUsableAccessToken(token, nowMs)) return;

    this.cache.delete(sessionId);
    if (this.cache.size >= MAX_CACHED_ACCESS_TOKENS) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(sessionId, token);
  }

  private pruneUnusableAccessTokens(nowMs: number): void {
    for (const [id, token] of this.cache) {
      if (!this.isUsableAccessToken(token, nowMs)) this.cache.delete(id);
    }
  }

  private isUsableAccessToken(token: CachedAccessToken, nowMs: number): boolean {
    return token.expiresAtMs - nowMs >= ACCESS_TOKEN_REFRESH_MARGIN_MS;
  }

  /**
   * Handles CCP's `invalid_grant` (ADR 0024): re-reads the session first so a concurrent token
   * rotation is retried once. If the same token is still stored, does NOT destructively clear the
   * repository row (a concurrent rotation may still be awaiting persistence), and instead records
   * the session's non-secret storage version and expiry in a bounded map to stop repeated CCP
   * calls until a newer version is stored or the marker expires/is evicted.
   */
  private async handleInvalidGrant(
    sessionId: SessionId,
    deadToken: string,
    characterId: CharacterId,
    generation: number,
    canRetry: boolean,
  ): Promise<VersionedSession | null> {
    this.cache.delete(sessionId);
    if (this.wasEvicted(sessionId, generation)) {
      this.rejectedRefreshVersions.delete(sessionId);
      return null;
    }

    const latest = await this.sessions.getVersioned(sessionId);
    if (
      latest === null ||
      !isSessionActive(latest.session, this.now()) ||
      latest.session.characterId !== characterId ||
      this.wasEvicted(sessionId, generation)
    ) {
      this.rejectedRefreshVersions.delete(sessionId);
      return null;
    }
    if (latest.session.refreshToken === null) {
      this.rejectedRefreshVersions.delete(sessionId);
      return null;
    }
    if (latest.session.refreshToken !== deadToken) {
      this.rejectedRefreshVersions.delete(sessionId);
      return canRetry ? latest : null;
    }

    this.recordRejectedRefresh(sessionId, latest.version, latest.session.expiresAt);
    // Never log tokens or raw error messages; only fixed reason and character id.
    console.warn(
      `EVE SSO refresh token rejected (event=esi_token_refresh_rejected, reason=invalid_grant, characterId=${String(characterId)})`,
    );
    return null;
  }

  private recordRejectedRefresh(sessionId: SessionId, version: number, expiresAt: Date): void {
    const nowMs = this.now().getTime();
    const expiresAtMs = expiresAt.getTime();
    this.pruneExpiredRejectedRefreshes(nowMs);
    this.rejectedRefreshVersions.delete(sessionId);
    if (nowMs >= expiresAtMs) return;
    while (this.rejectedRefreshVersions.size >= MAX_REJECTED_REFRESH_MARKERS) {
      const oldest = this.rejectedRefreshVersions.keys().next().value;
      if (oldest === undefined) break;
      this.rejectedRefreshVersions.delete(oldest);
    }
    this.rejectedRefreshVersions.set(sessionId, { version, expiresAtMs });
  }

  private pruneExpiredRejectedRefreshes(nowMs: number): void {
    for (const [id, marker] of this.rejectedRefreshVersions) {
      if (nowMs >= marker.expiresAtMs) {
        this.rejectedRefreshVersions.delete(id);
      }
    }
  }

  private isLatestCompatible(
    latest: VersionedSession | null,
    sessionId: SessionId,
    characterId: CharacterId,
    refreshedScopes: readonly string[],
    generation: number,
  ): latest is VersionedSession {
    return (
      latest !== null &&
      isSessionActive(latest.session, this.now()) &&
      latest.session.characterId === characterId &&
      latest.session.refreshToken !== null &&
      isScopeSubset(refreshedScopes, latest.session.scopes) &&
      !this.wasEvicted(sessionId, generation)
    );
  }

  private wasEvicted(sessionId: SessionId, generation: number): boolean {
    return (this.evictedGeneration.get(sessionId) ?? 0) !== generation;
  }
}

function sameScopes(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((scope, index) => scope === b[index]);
}

function isScopeSubset(candidate: readonly string[], allowed: readonly string[]): boolean {
  if (candidate.length === 0) return true;
  const allowedSet = new Set(allowed);
  return candidate.every((scope) => allowedSet.has(scope));
}

export const ESI_TOKEN_USECASE_TOKEN = createToken<EsiTokenUseCase>("identity.EsiTokenUseCase");
