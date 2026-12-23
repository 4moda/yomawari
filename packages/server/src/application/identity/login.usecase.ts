import { log } from "../../utils/logger";
import { createToken } from "../../di/token";
import { ownerIdForCharacter } from "@yomawari/shared/domain/shared-kernel/owner-id.value";
import {
  InvalidSessionError,
  startSession,
  type Session,
  type SessionId,
  type SessionMetadata,
} from "@yomawari/shared/domain/identity/session.entity";
import type { ConfirmCharacterOwnerUseCase } from "./confirm-character-owner.usecase";
import type { SessionEndHooks } from "./delete-saved-data.usecase";
import type { EsiTokenUseCase } from "./esi-token.usecase";
import {
  SsoInvalidGrantError,
  type EveSso,
  type SsoLogin,
  type SsoLoginStart,
} from "./eve-sso.port";
import type { OwnedDataLifetime } from "./owned-data-lifetime.port";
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
  /** For the sessions of a previous owner of the character. */
  readonly sessionEndHooks?: SessionEndHooks;
  readonly beforeReplacing?: (id: SessionId) => Promise<void>;
  /** True only if the local account store already saved the replacement session. */
  readonly saveBoundSession?: (
    session: Session,
    ownerHash: string | undefined,
    previousId: SessionId | null,
  ) => Promise<boolean>;
  /** Local roster only. A failed binding must not replace the browser's previous session. */
  readonly bindVerifiedSession?: (
    session: SessionMetadata,
    ownerHash: string | undefined,
  ) => Promise<void>;
}

/** Fixed diagnostic reason codes for a failed login callback (never raw error messages). */
export type FinishLoginFailureReason =
  | "missing_login_cookie"
  | "state_mismatch"
  | "missing_code"
  | "invalid_grant"
  | "code_exchange_failed"
  | "invalid_session"
  | "owner_check_failed"
  | "account_binding_failed";

export type FinishLoginResult =
  | { readonly kind: "loggedIn"; readonly secret: string; readonly session: Session }
  /** Fixed diagnostic reason code for the server log only. */
  | { readonly kind: "failed"; readonly reason: FinishLoginFailureReason };

/** Logging in with EVE SSO: start (redirect to CCP) and finish (the callback). */
export class LoginUseCase {
  constructor(
    private readonly sso: EveSso,
    private readonly sessions: SessionRepository,
    private readonly secrets: SessionSecrets,
    private readonly esiTokens: Pick<EsiTokenUseCase, "evict"> | null = null,
    private readonly ownedData: OwnedDataLifetime | null = null,
    private readonly owner: Pick<ConfirmCharacterOwnerUseCase, "confirm"> | null = null,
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
    const verified = await redeemVerifiedLogin(this.sso, input);
    if (verified.kind === "failed") return verified;
    const { login } = verified;
    const { oldSecret } = input;

    const secret = this.secrets.newSecret();
    let session: Session;
    try {
      session = startSession({ id: this.secrets.idOf(secret), ...login, createdAt: this.now() });
    } catch (error) {
      // What CCP sent breaks a session rule (an empty name, say): a failed login, not a crash.
      if (error instanceof InvalidSessionError) return failed("invalid_session");
      throw error;
    }
    try {
      await this.owner?.confirm(
        session.characterId,
        login.characterOwnerHash,
        input.sessionEndHooks,
      );
    } catch {
      // A previous owner's data may still be there: no session until it is gone.
      return failed("owner_check_failed");
    }
    const oldId = oldSecret === null ? null : this.secrets.idOf(oldSecret);
    if (await input.saveBoundSession?.(session, login.characterOwnerHash, oldId)) {
      if (oldId !== null) this.esiTokens?.evict(oldId);
      return { kind: "loggedIn", secret, session };
    }
    if (input.bindVerifiedSession) {
      await this.sessions.put(session);
      try {
        await input.bindVerifiedSession(session, login.characterOwnerHash);
      } catch {
        await this.sessions.delete(session.id);
        return failed("account_binding_failed");
      }
    }
    if (oldId !== null) {
      await input.beforeReplacing?.(oldId);
      this.esiTokens?.evict(oldId);
      await this.sessions.delete(oldId);
    }
    if (!input.bindVerifiedSession) await this.sessions.put(session);
    try {
      // Each session ends after 30 days, so whoever uses the app logs in at least that often.
      await this.ownedData?.extend(ownerIdForCharacter(session.characterId));
    } catch {
      // The next login tries again, long before the data expires.
      log.warn({ event: "owned_data_extend_failed" });
    }
    return { kind: "loggedIn", secret, session };
  }
}

type VerifiedLogin =
  | { readonly kind: "verified"; readonly login: SsoLogin }
  | Extract<FinishLoginResult, { kind: "failed" }>;

/** Validate the same callback and exchange in either persistence model, before handling credentials. */
export async function redeemVerifiedLogin(
  sso: Pick<EveSso, "exchangeCode">,
  input: Pick<FinishLoginInput, "code" | "state" | "pending">,
): Promise<VerifiedLogin> {
  const { code, state, pending } = input;
  if (pending === null) return failed("missing_login_cookie");
  if (state === undefined || state === "" || state !== pending.state) {
    return failed("state_mismatch");
  }
  if (code === undefined || code === "") return failed("missing_code");

  let login: SsoLogin;
  try {
    login = await sso.exchangeCode(code, pending.codeVerifier);
  } catch (error) {
    return failed(error instanceof SsoInvalidGrantError ? "invalid_grant" : "code_exchange_failed");
  }

  return { kind: "verified", login };
}

function failed(reason: FinishLoginFailureReason): Extract<FinishLoginResult, { kind: "failed" }> {
  return { kind: "failed", reason };
}

/** DI token for LoginUseCase; resolves to null when EVE SSO is not configured. */
export const LOGIN_USECASE_TOKEN = createToken<LoginUseCase | null>("identity.LoginUseCase");
