import { createToken } from "../../di/token";
import type { SessionId } from "@yomawari/shared/domain/identity/session.entity";

/** Makes the secret of a session cookie and the stored key derived from it (ADR 0010). */
export interface SessionSecrets {
  /** A new random secret for the session cookie. */
  newSecret(): string;
  /** The key a session is stored under: derived one way, so stored data is no usable cookie. */
  idOf(secret: string): SessionId;
}

export const SESSION_SECRETS_TOKEN = createToken<SessionSecrets>("identity.SessionSecrets");
