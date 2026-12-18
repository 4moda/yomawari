import { useCallback, useEffect, useState } from "react";
import type { AuthMeResponse, AuthSession } from "@yomawari/shared/auth";
import type { AuthApi } from "../../application/auth-api.port";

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
  readonly rosterApi?: AuthApi;
  readonly verifyOnlineRosterSelection?: (
    characterId: number,
    generation: number,
  ) => Promise<boolean>;
  /** True from the log out's start until its answer. */
  readonly loggingOut: boolean;
  /** Resolves to whether the server ended the session. */
  readonly logOut: () => Promise<boolean>;
}

export function activeSession(state: AuthState): AuthSession | null {
  return state.status === "ok" && state.value.loginAvailable ? state.value.session : null;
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
  }, [api]);

  const session = activeSession(state);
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
    const key = sessionKey(session);
    setLoggingOutFor(session);
    const result = await api.logout().catch(() => null);
    setLoggingOutFor((current) => (current === session ? null : current));
    if (result?.kind !== "ok") return false;
    setState((current) => {
      const active = activeSession(current);
      return current.status === "ok" && active !== null && sessionKey(active) === key
        ? { status: "ok", value: { loginAvailable: current.value.loginAvailable, session: null } }
        : current;
    });
    return true;
  }, [api, session]);

  const verifyOnlineRosterSelection = async (characterId: number, generation: number) => {
    if (session === null || state.status !== "ok" || !state.value.onlineRosterLocationsAvailable)
      return false;
    const result = await api.me(AbortSignal.timeout(10_000)).catch(() => null);
    if (result?.kind !== "ok") return false;
    const me = result.value;
    if (
      !me.loginAvailable ||
      !me.onlineRosterLocationsAvailable ||
      me.selectionGeneration !== generation + 1 ||
      me.session?.characterId !== characterId ||
      me.session.createdAt !== session.createdAt ||
      me.session.expiresAt !== session.expiresAt ||
      Date.parse(session.expiresAt) <= Date.now()
    )
      return false;
    setState((current) => (current === state ? { status: "ok", value: me } : current));
    return true;
  };

  return {
    state,
    verifyOnlineRosterSelection,
    rosterApi: api,
    loggingOut: session !== null && loggingOutFor === session,
    logOut,
  };
}
