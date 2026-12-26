/** EVE SSO login (ADR 0010): sends the browser to CCP. */
export const AUTH_LOGIN_PATH = "/api/auth/login";
/** Where CCP sends the browser back; registered with CCP as the callback URL. */
export const AUTH_CALLBACK_PATH = "/api/auth/callback";
/** DELETE: ends the session. */
export const AUTH_LOGOUT_PATH = "/api/v1/sessions/current";
/** Who is logged in. */
export const AUTH_ME_PATH = "/api/v1/sessions/current";

/**
 * After a failed login the server sends the browser to `/?login=failed` (one query parameter);
 * the web shows a short message and takes the parameter out of the address.
 */
export const AUTH_FAILED_QUERY = { name: "login", value: "failed" } as const;

/** The logged-in character's session, without internal tokens. Game names are never translated. */
export interface AuthSession {
  readonly characterId: number;
  readonly characterName: string;
  readonly scopes: readonly string[];
  /** UTC ISO 8601. */
  readonly createdAt: string;
  /** UTC ISO 8601. */
  readonly expiresAt: string;
}

/** The server binds the ticket and the connection to the session (login, expiry and scopes). */
export interface EventStream {
  readonly url: string;
  readonly expiresAt: string;
}

/** Body of `GET /api/v1/sessions/current`. Being logged out is not an error. */
export interface AuthMeResponse {
  /** False when the server has no EVE SSO settings: the login cannot be used. */
  readonly loginAvailable: boolean;
  /** Public Google Analytics ID of the site (ADR 0032). Left out when nothing is counted there. */
  readonly analyticsMeasurementId?: string;
  /** Public AdSense unit of the home page, `ca-pub-…/<slot>` (ADR 0033). Left out: no ads there. */
  readonly adUnit?: string;
  readonly session: AuthSession | null;
  /**
   * The terms version the character accepted last, null for none. Left out without a session, and
   * by a server that cannot record it (an older one): then nobody is asked.
   */
  readonly acceptedTermsVersion?: string | null;
  readonly eventStream?: EventStream | null;
}
