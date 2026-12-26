import { log } from "../../utils/logger";
import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { SessionEndHooks } from "../../application/identity/delete-saved-data.usecase";
import { AUTH_FAILED_QUERY, type AuthMeResponse, type EventStream } from "@yomawari/shared/auth";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  ESI_TOKEN_USECASE_TOKEN,
  type EsiAccessToken,
  type EsiTokenUseCase,
} from "../../application/identity/esi-token.usecase";
import {
  LOGIN_USECASE_TOKEN,
  type LoginUseCase,
  type PendingLogin,
} from "../../application/identity/login.usecase";
import {
  SESSION_USECASE_TOKEN,
  type SessionUseCase,
} from "../../application/identity/session.usecase";
import type { LocalAccountRoster } from "./local-account-roster.controller";
import type {
  Session,
  SessionId,
  SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";

export const AUTH_WEB_URL_TOKEN = createToken<string>("identity.AuthWebUrl");
/** Public setting for the web: the Google Analytics ID, null to count nothing (ADR 0032). */
export const ANALYTICS_MEASUREMENT_ID_TOKEN = createToken<string | null>(
  "identity.AnalyticsMeasurementId",
);
/** Public setting for the web: the AdSense unit of the home page, null for no ads (ADR 0033). */
export const AD_UNIT_TOKEN = createToken<string | null>("identity.AdUnit");

/** The values of the two auth cookies a request carried (ADR 0010); the routes read them. */
export interface AuthCookieValues {
  /** The login cookie: `<state>.<codeVerifier>` (both base64url, so neither has a dot). */
  readonly login: string | undefined;
  /** The session cookie: the session's secret. */
  readonly session: string | undefined;
}

/** Send the browser to CCP, and keep `loginCookie` until the callback. */
export interface LoginStart {
  readonly redirect: string;
  readonly loginCookie: string;
}

/** Result of authenticating a request's session cookie (usable by routes in any context). */
export interface AuthSessionResult {
  readonly characterId: CharacterId | null;
  readonly clearSession: boolean;
}

/** Result of resolving a valid ESI access token for a request's session cookie. */
export interface AuthEsiTokenResult {
  readonly token: EsiAccessToken | null;
  readonly clearSession: boolean;
  /** Opted-in local ESI operations recheck this exact binding before giving data back or saving. */
  readonly isEsiAuthorizationCurrent?: () => Promise<boolean>;
  /** Set when the refresh failed, so the `null` token may work next time. */
  readonly refreshFailed?: true;
}

/** Back to the web, with the new session's secret and lifetime on success. */
export interface CallbackResult {
  readonly redirect: string;
  readonly session: { readonly secret: string; readonly maxAgeSeconds: number } | null;
}

/**
 * The EVE SSO login and the session (ADR 0010). Knows nothing about HTTP: the routes turn its
 * results into redirects and cookies.
 */
@injectable()
export class AuthController {
  /**
   * `login` is null when EVE SSO is not configured. `webUrl` is the map URL, where the
   * callback sends the browser back.
   */
  constructor(
    @inject(LOGIN_USECASE_TOKEN) private readonly login: LoginUseCase | null,
    @inject(SESSION_USECASE_TOKEN) private readonly sessions: SessionUseCase,
    @inject(AUTH_WEB_URL_TOKEN) private readonly webUrl: string,
    @inject(ESI_TOKEN_USECASE_TOKEN)
    private readonly esiTokens: Pick<EsiTokenUseCase, "getAccessToken"> | null = null,
    @inject(ANALYTICS_MEASUREMENT_ID_TOKEN)
    private readonly analyticsMeasurementId: string | null = null,
    @inject(AD_UNIT_TOKEN) private readonly adUnit: string | null = null,
  ) {}

  startLogin(): LoginStart | ApiErrorResponse {
    if (this.login === null) return notConfigured();
    const { url, state, codeVerifier } = this.login.start();
    return { redirect: url, loginCookie: `${state}.${codeVerifier}` };
  }

  /**
   * Query: `code` and `state` from CCP, or `error` when the user declined. Any failure, even one
   * of the session store, goes back to the web with `?login=failed` and a line in the log.
   */
  async callback(
    query: Readonly<Record<string, string>>,
    cookies: AuthCookieValues,
    localRoster?: LocalAccountRoster,
    sessionEndHooks?: SessionEndHooks,
  ): Promise<CallbackResult | ApiErrorResponse> {
    if (this.login === null) return notConfigured();
    const failedUrl = new URL(this.webUrl);
    failedUrl.searchParams.set(AUTH_FAILED_QUERY.name, AUTH_FAILED_QUERY.value);
    const failed = { redirect: failedUrl.href, session: null };
    let result;
    try {
      result = await this.login.finish({
        code: query["code"],
        state: query["state"],
        pending: pendingLogin(cookies.login),
        oldSecret: cookies.session ?? null,
        ...(sessionEndHooks ? { sessionEndHooks } : {}),
        ...(localRoster
          ? {
              beforeReplacing: (id) => localRoster.revoke(id),
              ...(localRoster.saveBoundSession
                ? { saveBoundSession: localRoster.saveBoundSession.bind(localRoster) }
                : {
                    bindVerifiedSession: (session, ownerHash) =>
                      localRoster.bindVerifiedSession(session, ownerHash),
                  }),
            }
          : {}),
      });
    } catch {
      log.error({ event: "sso_login_failed", reason: "session_save_failed" });
      return failed;
    }
    if (result.kind === "failed") {
      // Only allowlisted OAuth 2.0 callback error codes may be logged; never trust arbitrary query input.
      const oauthError = query["error"];
      log.warn({
        event: "sso_login_failed",
        reason: result.reason,
        ...(oauthError !== undefined && ALLOWED_OAUTH_CALLBACK_ERRORS.has(oauthError)
          ? { oauthError }
          : {}),
      });
      return failed;
    }
    logLogin(result.session);
    const maxAgeSeconds = Math.floor((result.session.expiresAt.getTime() - Date.now()) / 1000);
    return {
      redirect: new URL(this.webUrl).href,
      session: { secret: result.secret, maxAgeSeconds },
    };
  }

  /** Resolves the logged-in character id from the session cookie, if any. */
  async authenticate(cookies: AuthCookieValues): Promise<AuthSessionResult> {
    const session =
      this.login === null ? null : await this.sessions.current(cookies.session ?? null);
    return {
      characterId: session?.characterId ?? null,
      clearSession: session === null && cookies.session !== undefined,
    };
  }

  /**
   * Resolves an ESI access token for the session cookie, if active and refreshable. Clears an
   * expired/unknown session cookie; on refresh failure (revoked token or upstream error), logs a
   * brief warning without secrets and returns `token: null` so the caller can fall back to data without ESI personalization.
   */
  async esiToken(cookies: AuthCookieValues): Promise<AuthEsiTokenResult> {
    const session =
      this.login === null ? null : await this.sessions.current(cookies.session ?? null);
    if (session === null) {
      return { token: null, clearSession: cookies.session !== undefined };
    }
    if (this.esiTokens === null) {
      return { token: null, clearSession: false };
    }
    try {
      const token = await this.esiTokens.getAccessToken(session.id);
      return { token, clearSession: false };
    } catch {
      log.warn({ event: "esi_token_refresh_failed", reason: "refresh_failed" });
      return { token: null, clearSession: false, refreshFailed: true };
    }
  }

  /** Who is logged in. `clearSession` when the cookie names no active session. */
  async me(
    cookies: AuthCookieValues,
    issueStream?: (session: SessionMetadata) => EventStream | null | Promise<EventStream | null>,
    localRoster?: LocalAccountRoster,
  ): Promise<{ body: AuthMeResponse; clearSession: boolean }> {
    const session =
      this.login === null ? null : await this.sessions.current(cookies.session ?? null);
    return {
      body: {
        loginAvailable: this.login !== null,
        ...(this.analyticsMeasurementId === null
          ? {}
          : { analyticsMeasurementId: this.analyticsMeasurementId }),
        ...(this.adUnit === null ? {} : { adUnit: this.adUnit }),
        ...(session !== null && localRoster && (await localRoster.hasBinding(session))
          ? { rosterAvailable: true as const }
          : {}),
        ...(issueStream === undefined
          ? {}
          : {
              eventStream: session === null ? null : await issueStream(session),
            }),
        session:
          session === null
            ? null
            : {
                characterId: session.characterId,
                characterName: session.characterName,
                scopes: [...session.scopes],
                createdAt: session.createdAt.toISOString(),
                expiresAt: session.expiresAt.toISOString(),
              },
      },
      clearSession: session === null && cookies.session !== undefined,
    };
  }

  /** Ends the session (if any); the routes clear the cookie and return 204. */
  async logout(
    cookies: AuthCookieValues,
    onEnd?: (id: SessionId) => void,
    localRoster?: LocalAccountRoster,
    afterRemoved?: (id: SessionId) => Promise<void>,
  ): Promise<void> {
    if (localRoster && cookies.session !== undefined) {
      const session = await this.sessions.current(cookies.session);
      if (session !== null) await localRoster.revoke(session.id);
    }
    await this.sessions.logOut(cookies.session ?? null, onEnd, afterRemoved);
  }
}

function notConfigured(): ApiErrorResponse {
  return apiError("unavailable", "SSO not configured");
}

export function pendingLogin(cookie: string | undefined): PendingLogin | null {
  const [state, codeVerifier, extra] = cookie?.split(".") ?? [];
  if (state === undefined || codeVerifier === undefined || extra !== undefined) return null;
  return { state, codeVerifier };
}

/** Record the successful grant without identifiers or token values. */
function logLogin(session: Session): void {
  log.info({
    event: "sso_login_succeeded",
    scopeCount: session.scopes.length,
    hasRefreshToken: session.refreshToken !== null,
  });
}

/** Standard OAuth 2.0 authorization callback error codes (RFC 6749 §4.1.2.1). */
const ALLOWED_OAUTH_CALLBACK_ERRORS = new Set([
  "access_denied",
  "invalid_request",
  "unauthorized_client",
  "unsupported_response_type",
  "invalid_scope",
  "server_error",
  "temporarily_unavailable",
]);

export const AUTH_CONTROLLER_TOKEN = createToken<AuthController>("identity.AuthController");
