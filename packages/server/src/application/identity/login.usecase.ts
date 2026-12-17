import { createToken } from "../../di/token";
import {
  InvalidSessionError,
  startSession,
  type Session,
} from "@yomawari/domain/identity/session.entity";
import type { EsiTokenUseCase } from "./esi-token.usecase";
import type { EveSso, SsoLogin, SsoLoginStart } from "./eve-sso.port";
import type { SessionRepository } from "./session-repository.port";
import type { SessionSecrets } from "./session-secrets.port";

/** What the login cookie holds between the start and the callback. */
export interface PendingLogin {
  readonly state: string;
  readonly codeVerifier: string;
}

export interface FinishLoginInput {
  /** `code` and `state` from the callback's query; missing when the user declined, say. */
  readonly code: string | undefined;
  readonly state: string | undefined;
  /** From the login cookie; null without one. */
  readonly pending: PendingLogin | null;
  /** The secret of the session cookie the browser already had, if any. */
  readonly oldSecret: string | null;
}

export type FinishLoginResult =
  | { readonly kind: "loggedIn"; readonly secret: string; readonly session: Session }
  /** `reason` is English, for the server log only. */
  | { readonly kind: "failed"; readonly reason: string };

/** Logging in with EVE SSO: start (redirect to CCP) and finish (the callback). */
export class LoginUseCase {
  constructor(
    private readonly sso: EveSso,
    private readonly sessions: SessionRepository,
    private readonly secrets: SessionSecrets,
    private readonly esiTokens: Pick<EsiTokenUseCase, "evict"> | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  start(): SsoLoginStart {
    return this.sso.startLogin();
  }

  /**
   * Checks the state against the login cookie, exchanges the code, and saves a new session with a
   * new secret. A session the browser already had is deleted, so no old secret stays valid
   * (session fixation).
   */
  async finish(input: FinishLoginInput): Promise<FinishLoginResult> {
    const { code, state, pending, oldSecret } = input;
    if (pending === null) return failed("No login in progress: the login cookie is missing");
    if (state === undefined || state === "" || state !== pending.state) {
      return failed("The state is missing or does not match the login cookie");
    }
    if (code === undefined || code === "") return failed("The callback has no code");

    let login: SsoLogin;
    try {
      login = await this.sso.exchangeCode(code, pending.codeVerifier);
    } catch (error) {
      return failed(`EVE SSO did not log in: ${messageOf(error)}`);
    }

    const secret = this.secrets.newSecret();
    let session: Session;
    try {
      session = startSession({ id: this.secrets.idOf(secret), ...login, createdAt: this.now() });
    } catch (error) {
      // What CCP sent breaks a session rule (an empty name, say): a failed login, not a crash.
      if (error instanceof InvalidSessionError) return failed(messageOf(error));
      throw error;
    }
    if (oldSecret !== null) {
      const oldId = this.secrets.idOf(oldSecret);
      this.esiTokens?.evict(oldId);
      await this.sessions.delete(oldId);
    }
    await this.sessions.put(session);
    return { kind: "loggedIn", secret, session };
  }
}

function failed(reason: string): FinishLoginResult {
  return { kind: "failed", reason };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** DI token for LoginUseCase; resolves to null when EVE SSO is not configured. */
export const LOGIN_USECASE_TOKEN = createToken<LoginUseCase | null>("identity.LoginUseCase");
