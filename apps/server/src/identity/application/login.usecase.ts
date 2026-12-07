import { createHash, randomBytes } from "node:crypto";
import { startSession, toSessionId, type Session, type SessionId } from "../domain/session.entity";
import type { EveSso, SsoLogin, SsoLoginStart } from "./eve-sso.port";
import type { SessionRepository } from "./session-repository.port";

/** A new session secret for the cookie: 32 random bytes (ADR 0010). */
export function newSessionSecret(): string {
  return randomBytes(32).toString("base64url");
}

/** The stored key of a session: the SHA-256 of its secret, so stored data is no usable cookie. */
export function sessionIdOf(secret: string): SessionId {
  return toSessionId(createHash("sha256").update(secret).digest("hex"));
}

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
    if (state !== pending.state) return failed("The state does not match the login cookie");
    if (code === undefined || code === "") return failed("The callback has no code");

    let login: SsoLogin;
    try {
      login = await this.sso.exchangeCode(code, pending.codeVerifier);
    } catch (error) {
      return failed(`EVE SSO did not log in: ${error instanceof Error ? error.message : "?"}`);
    }

    if (oldSecret !== null) await this.sessions.delete(sessionIdOf(oldSecret));
    const secret = newSessionSecret();
    const session = startSession({ id: sessionIdOf(secret), ...login, createdAt: this.now() });
    await this.sessions.put(session);
    return { kind: "loggedIn", secret, session };
  }
}

function failed(reason: string): FinishLoginResult {
  return { kind: "failed", reason };
}
