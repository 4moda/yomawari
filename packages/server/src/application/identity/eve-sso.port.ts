import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";

/** Where to send the browser to log in, and what to keep in the login cookie until the callback. */
export interface SsoLoginStart {
  readonly url: string;
  readonly state: string;
  /** PKCE: sent with the code at the callback. Secret, like the state it travels with. */
  readonly codeVerifier: string;
}

/** What a finished login gives: the checked character, its scopes and the refresh token. */
export interface SsoLogin {
  readonly characterId: CharacterId;
  readonly characterName: string;
  /** CCP's verified owner hash for this character only. Server-side registration use only. */
  readonly characterOwnerHash?: string;
  readonly scopes: readonly string[];
  /** null when CCP gives none (its docs say it may not; ADR 0010). */
  readonly refreshToken: string | null;
}

/** What a refresh gives: a new checked access token, and a new refresh token if CCP rotated it. */
export interface SsoRefreshedToken {
  readonly characterId: CharacterId;
  /** Checked against the same character's durable claim by canonical account grants. */
  readonly characterOwnerHash?: string;
  readonly accessToken: string;
  /** When the access token ends (its `exp` claim). */
  readonly expiresAt: Date;
  /** The scopes of the access token. */
  readonly scopes: readonly string[];
  /** CCP rotates refresh tokens (ADR 0010): the one to keep from now on; null when it sent none. */
  readonly refreshToken: string | null;
}

/** CCP no longer accepts the grant (`invalid_grant`, e.g. a revoked refresh token): retrying is useless. */
export class SsoInvalidGrantError extends Error {
  override readonly name = "SsoInvalidGrantError";
}

/** EVE SSO (ADR 0010). Implemented in infrastructure; faked in specs. */
export interface EveSso {
  /** A new state and PKCE verifier, and the authorize URL that carries them. */
  startLogin(): SsoLoginStart;
  /**
   * Exchanges the callback's code and checks the access token (signature, issuer, audience,
   * expiry). Rejects when CCP refuses or the token does not check out.
   */
  exchangeCode(code: string, codeVerifier: string): Promise<SsoLogin>;
  /**
   * Trades a refresh token for a new access token, checked like the one of a login. Rejects when
   * CCP refuses (with SsoInvalidGrantError when the token was revoked or is no longer valid) or
   * the token does not check out. A used refresh token
   * may stop working, so two refreshes of one token must not run at the same time.
   */
  refresh(refreshToken: string): Promise<SsoRefreshedToken>;
  /** Revokes a refresh token at CCP. Rejects when the request fails. */
  revoke(refreshToken: string): Promise<void>;
}

/** DI token for EVE SSO; resolves to null when SSO is not configured. */
export const EVE_SSO_TOKEN = createToken<EveSso | null>("identity.EveSso");
