import { createToken } from "../../di/token";
import type { CharacterId } from "../../shared-kernel/character-id.value";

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
  readonly scopes: readonly string[];
  /** null when CCP gives none (its docs say it may not; ADR 0010). */
  readonly refreshToken: string | null;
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
  /** Revokes a refresh token at CCP. Rejects when the request fails. */
  revoke(refreshToken: string): Promise<void>;
}

/** DI token for EVE SSO; resolves to null when SSO is not configured. */
export const EVE_SSO_TOKEN = createToken<EveSso | null>("identity.EveSso");
