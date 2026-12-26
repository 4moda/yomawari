import { useCallback, useEffect, useState } from "react";
import type { AuthLinkedCharacter, AuthMeResponse, AuthSession } from "@yomawari/shared/auth";
import { TERMS_VERSION } from "@yomawari/shared/terms";
import type { AuthApi } from "../../application/auth-api.port";
import { useAnalytics } from "../providers/analytics.provider";

/** The wait before asking who is logged in again after a failure; it doubles each time. */
export const AUTH_RETRY_MS = 1_000;
/** The longest wait between two tries. */
export const AUTH_RETRY_MAX_MS = 60_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

export type AuthState =
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly value: AuthMeResponse }
  | { readonly status: "error" };

export interface Auth {
  readonly state: AuthState;
  /** True from the log out's start until its answer. */
  readonly loggingOut: boolean;
  /** Resolves to whether the server ended the session. */
  readonly logOut: () => Promise<boolean>;
  /** Takes an added character out of this browser. Resolves to whether the server did. */
  readonly removeCharacter: (characterId: number) => Promise<boolean>;
  /** Resolves to whether the server recorded that the current terms were accepted. */
  readonly acceptTerms: () => Promise<boolean>;
  /** Resolves to whether the server deleted everything it keeps for the pilot, the login included. */
  readonly deleteSavedData: () => Promise<boolean>;
}

/** Who is logged in, whether the terms were accepted or not. */
export function loginSession(state: AuthState): AuthSession | null {
  return state.status === "ok" && state.value.loginAvailable ? state.value.session : null;
}

/** The session the app may use: none until the current terms are accepted. */
export function activeSession(state: AuthState): AuthSession | null {
  if (state.status !== "ok") return null;
  // Left out by a server that cannot record it: nobody is asked.
  const accepted = state.value.acceptedTermsVersion;
  const asked = accepted !== undefined && accepted !== TERMS_VERSION;
  return asked ? null : loginSession(state);
}

const NO_CHARACTERS: readonly AuthLinkedCharacter[] = [];

/** The characters added to the login (ADR 0034). */
export function linkedCharacters(state: AuthState): readonly AuthLinkedCharacter[] {
  return (state.status === "ok" && state.value.linkedCharacters) || NO_CHARACTERS;
}

export function sessionKey(session: AuthSession): string {
  return `${String(session.characterId)}:${session.createdAt}`;
}

/**
 * Loads who is logged in once for the provider, and handles log out.
 * A failed load is tried again until it succeeds: the map page stays mounted across pages, so one
 * short outage (a server restart) would otherwise leave it logged out until a reload.
 * A successful log out clears only the session it started with, without another read.
 * A failed log out keeps the last state: the session may still be there, and the caller says so.
 */
export function useAuthState(api: AuthApi): Auth {
  const analytics = useAnalytics();
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const [loggingOutFor, setLoggingOutFor] = useState<AuthSession | null>(null);

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (wait: number) => {
      const result = await api.me().catch(() => null);
      if (!current) return;
      if (result?.kind === "ok") {
        const value = result.value;
        // Before the state: what it shows may already count something.
        analytics?.configure(value.analyticsMeasurementId);
        const expiresAt = Date.parse(value.session?.expiresAt ?? "");
        setState({
          status: "ok",
          value: expiresAt <= Date.now() ? { ...value, session: null } : value,
        });
        return;
      }
      setState({ status: "error" });
      timer = setTimeout(() => void ask(Math.min(wait * 2, AUTH_RETRY_MAX_MS)), wait);
    };
    void ask(AUTH_RETRY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, analytics]);

  const session = loginSession(state);
  useEffect(() => {
    if (session === null) return;
    const expiresAt = Date.parse(session.expiresAt);
    let timer: ReturnType<typeof setTimeout>;
    const checkExpiry = () => {
      clearTimeout(timer);
      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        // A 30-day session exceeds the longest delay supported by setTimeout.
        timer = setTimeout(checkExpiry, Math.min(remaining, MAX_TIMEOUT_MS));
        return;
      }
      setState((current) =>
        current.status === "ok" && current.value.session === session
          ? { status: "ok", value: { ...current.value, session: null } }
          : current,
      );
    };
    checkExpiry();
    window.addEventListener("focus", checkExpiry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", checkExpiry);
    };
  }, [session]);

  const logOut = useCallback(async () => {
    if (session === null) return false;
    setLoggingOutFor(session);
    const result = await api.logout().catch(() => null);
    setLoggingOutFor((current) => (current === session ? null : current));
    if (result?.kind !== "ok") return false;
    setState((current) => withoutSession(current, session));
    return true;
  }, [api, session]);

  const deleteSavedData = useCallback(async () => {
    if (session === null) return false;
    const result = await api.deleteSavedData?.(session.characterId).catch(() => null);
    if (result?.kind !== "ok") return false;
    setState((current) => withoutSession(current, session));
    return true;
  }, [api, session]);

  const removeCharacter = useCallback(
    async (characterId: number) => {
      const result = await api.removeCharacter?.(characterId).catch(() => null);
      if (result?.kind !== "ok") return false;
      setState((current) =>
        current.status === "ok" && current.value.linkedCharacters
          ? {
              status: "ok",
              value: {
                ...current.value,
                linkedCharacters: current.value.linkedCharacters.filter(
                  (character) => character.characterId !== characterId,
                ),
              },
            }
          : current,
      );
      return true;
    },
    [api],
  );

  const acceptTerms = useCallback(async () => {
    if (session === null) return false;
    const result = await api.acceptTerms?.(session.characterId, TERMS_VERSION).catch(() => null);
    if (result?.kind !== "ok") return false;
    setState((current) =>
      current.status === "ok" && current.value.session === session
        ? { status: "ok", value: { ...current.value, acceptedTermsVersion: TERMS_VERSION } }
        : current,
    );
    return true;
  }, [api, session]);

  return {
    state,
    loggingOut: session !== null && loggingOutFor === session,
    logOut,
    removeCharacter,
    acceptTerms,
    deleteSavedData,
  };
}

/** The state after this session ended; a newer login stays. */
function withoutSession(state: AuthState, ended: AuthSession): AuthState {
  const session = loginSession(state);
  return state.status === "ok" && session !== null && sessionKey(session) === sessionKey(ended)
    ? { status: "ok", value: { loginAvailable: state.value.loginAvailable, session: null } }
    : state;
}
