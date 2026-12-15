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

/** The logged-in character. Game names are never translated. */
export interface AuthCharacter {
  readonly id: number;
  readonly name: string;
}

/** Body of `GET /api/v1/sessions/current` and `DELETE /api/v1/sessions/current`. Being logged out is not an error. */
export interface AuthMeResponse {
  readonly character: AuthCharacter | null;
  /** False when the server has no EVE SSO settings: the login cannot be used. */
  readonly loginAvailable: boolean;
}
