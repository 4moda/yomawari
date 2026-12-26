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
   * by a server that cannot record it (an older one, the account previews): then nobody is asked.
   */
  readonly acceptedTermsVersion?: string | null;
  /** The local server can list and add registered characters for this session. */
  readonly rosterAvailable?: true;
  /** The existing single-character session can explicitly enroll through fresh SSO. */
  readonly accountSetupAvailable?: true;
  /** Only set for a local fixture with working character selection. */
  readonly selectionGeneration?: number;
  /** Independent capabilities of the explicit local Settings preview fixtures. */
  readonly sharedSettingsAvailable?: true;
  readonly characterAnsiblexAvailable?: true;
  readonly autoAnsiblexAvailable?: true;
  /** Only the explicit local fixture uses the standard static universe map without the Feed. */
  readonly staticUniverseMapAvailable?: true;
  /** Only the explicit local static-map preview can read the unclassified latest snapshot. */
  readonly latestSnapshotAvailable?: true;
  /** Explicit local static-map fixture with same-account online locations. */
  readonly onlineRosterLocationsAvailable?: true;
  readonly browserIntelAvailable?: true;
  readonly eventStream?: EventStream | null;
}

/** Explicitly enabled local account roster; no tokens or internal account/session identifiers. */
export const AUTH_ROSTER_PATH = "/api/v1/sessions/current/characters";
export const AUTH_ROSTER_SETUP_QUERY = { name: "setup", value: "1" } as const;
/** Local fixture only. The regular server does not mount this action. */
export const AUTH_SELECT_CHARACTER_PATH = "/api/v1/sessions/current/active-character";
export interface AuthSelectCharacterRequest {
  readonly characterId: number;
  readonly generation: number;
}

export interface AuthRosterResponse {
  readonly activeCharacterId: number;
  readonly characters: readonly {
    readonly characterId: number;
    readonly characterName: string | null;
  }[];
}
/** Local fixture only; does not take a selected or target character ID. */
export const AUTH_ONLINE_ROSTER_LOCATIONS_PATH = "/api/v1/sessions/current/online-locations";

export interface CharacterAnsiblexEvidence {
  readonly lastVerifiedSyncAtMs: number;
  readonly bridges: readonly { readonly from: number; readonly to: number }[];
}

export interface AuthOnlineRosterLocationsResponse {
  /** UTC start of this online/location observation, not a cached marker timestamp. */
  readonly observedAt: string;
  readonly markers: readonly {
    readonly characterId: number;
    readonly characterName: string | null;
    readonly systemId: number;
    /** Absent if not enabled or no successful verified search is known. */
    readonly ansiblex?: CharacterAnsiblexEvidence;
  }[];
}

export interface AuthAddCharacterStartResponse {
  readonly redirect: string;
}
