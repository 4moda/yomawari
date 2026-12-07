import type { EveSsoConfig } from "./eve-sso.client";

/** Through the Vite dev server's /api proxy, so the cookies are on the web's origin (ADR 0010). */
export const DEFAULT_CALLBACK_URL = "http://localhost:5173/api/auth/callback";

/** The auth settings the server is built with. */
export interface AuthSettings {
  /** null when EVE_SSO_CLIENT_ID or EVE_SSO_CLIENT_SECRET is missing: login is unavailable. */
  readonly sso: EveSsoConfig | null;
  /** The web's root (the callback URL's origin): where a login ends, and the CSRF origin. */
  readonly webUrl: string;
  /** Secure (__Host-) cookies when the callback URL is https. */
  readonly secureCookies: boolean;
}

/**
 * Reads the EVE_SSO_* variables (ADR 0010). An empty value counts as missing. Throws for a
 * callback URL that is not a URL, so a typo stops the server at startup.
 */
export function loadAuthSettings(env: Readonly<Record<string, string | undefined>>): AuthSettings {
  const clientId = env["EVE_SSO_CLIENT_ID"]?.trim() ?? "";
  const clientSecret = env["EVE_SSO_CLIENT_SECRET"]?.trim() ?? "";
  const callbackUrl = env["EVE_SSO_CALLBACK_URL"]?.trim() || DEFAULT_CALLBACK_URL;
  const scopes = (env["EVE_SSO_SCOPES"] ?? "").split(/\s+/).filter((scope) => scope !== "");
  const callback = new URL(callbackUrl);
  if (callback.protocol !== "http:" && callback.protocol !== "https:") {
    throw new Error(`EVE_SSO_CALLBACK_URL must be an http or https URL, got ${callbackUrl}`);
  }
  return {
    sso:
      clientId === "" || clientSecret === ""
        ? null
        : { clientId, clientSecret, callbackUrl, scopes },
    webUrl: `${callback.origin}/`,
    secureCookies: callback.protocol === "https:",
  };
}
