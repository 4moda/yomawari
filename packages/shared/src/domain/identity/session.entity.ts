import type { CharacterId } from "../shared-kernel/character-id.value";

/** Days from login until a session ends. Using the session does not extend it. */
export const SESSION_LIFETIME_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The key of a session. The cookie holds a secret and the key is derived from it (ADR 0010), so
 * the domain only needs it to be a non-empty string.
 */
export type SessionId = string & { readonly __brand: "SessionId" };

/** Throws a RangeError for an empty string. */
export function toSessionId(value: string): SessionId {
  if (value === "") throw new RangeError("A session id must not be empty");
  return value as SessionId;
}

/** A browser logged in as one character (the aggregate Session in docs/domain/contexts.md). */
export interface SessionMetadata {
  readonly id: SessionId;
  readonly characterId: CharacterId;
  /** The character name from EVE SSO. Game names are never translated. */
  readonly characterName: string;
  /** The ESI scopes the character granted. */
  readonly scopes: readonly string[];
  readonly createdAt: Date;
  /** The session is not used from this time on. */
  readonly expiresAt: Date;
}

export interface Session extends SessionMetadata {
  /**
   * EVE SSO refresh token, to get ESI access tokens later. Stays on the server. null when CCP gave
   * none (its docs say it may not, though a login without scopes got one; ADR 0010).
   */
  readonly refreshToken: string | null;
}

export class InvalidSessionError extends Error {
  override readonly name = "InvalidSessionError";
}

/** Checks the rules and returns a frozen copy (the dates are copied, as a Date can change). */
export function createSessionMetadata(props: SessionMetadata): SessionMetadata {
  const { id, characterId, characterName, scopes, createdAt, expiresAt } = props;
  if (characterName.trim() === "") throw new InvalidSessionError("The character has no name");
  if (scopes.some((scope) => scope === "" || /\s/.test(scope))) {
    throw new InvalidSessionError("A scope is empty or has a space");
  }
  if (new Set(scopes).size !== scopes.length) {
    throw new InvalidSessionError("The scopes repeat");
  }
  if (Number.isNaN(createdAt.getTime()) || !(expiresAt.getTime() > createdAt.getTime())) {
    throw new InvalidSessionError("A session must end after it starts");
  }
  // Named fields only, so an extra property of the input is not kept (or stored).
  return Object.freeze({
    id,
    characterId,
    characterName,
    scopes: Object.freeze([...scopes]),
    createdAt: new Date(createdAt),
    expiresAt: new Date(expiresAt),
  });
}

export function createSession(props: Session): Session {
  if (props.refreshToken === "") throw new InvalidSessionError("The refresh token is empty");
  return Object.freeze({ ...createSessionMetadata(props), refreshToken: props.refreshToken });
}

/** A new session at login: it ends SESSION_LIFETIME_DAYS after `createdAt`. */
export function startSession(props: Omit<Session, "expiresAt">): Session {
  const expiresAt = new Date(props.createdAt.getTime() + SESSION_LIFETIME_DAYS * DAY_MS);
  return createSession({ ...props, expiresAt });
}

/** False from `expiresAt` on: the user logs in again. */
export function isSessionActive(session: Pick<SessionMetadata, "expiresAt">, now: Date): boolean {
  return now.getTime() < session.expiresAt.getTime();
}
