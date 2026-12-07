/** EVE SSO login (ADR 0010): sends the browser to CCP. */
export const AUTH_LOGIN_PATH = "/api/auth/login";
/** Where CCP sends the browser back; registered with CCP as the callback URL. */
export const AUTH_CALLBACK_PATH = "/api/auth/callback";
/** POST: ends the session. */
export const AUTH_LOGOUT_PATH = "/api/auth/logout";
/** Who is logged in. */
export const AUTH_ME_PATH = "/api/auth/me";

/** The logged-in character. Game names are never translated. */
export interface AuthCharacter {
  readonly id: number;
  readonly name: string;
}

/** Body of `GET /api/auth/me` and `POST /api/auth/logout`. Being logged out is not an error. */
export interface AuthMeResponse {
  readonly character: AuthCharacter | null;
  /** False when the server has no EVE SSO settings: the login cannot be used. */
  readonly loginAvailable: boolean;
}
