import { useCallback, useEffect, useState } from "react";
import type { AuthMeResponse } from "@yomawari/shared/auth";
import { useAuthApi } from "../providers/auth-api.provider";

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
}

/**
 * Who is logged in, loaded from the AuthApiProvider, and the log out.
 * A failed load is tried again until it succeeds: the map page stays mounted across pages, so one
 * short outage (a server restart) would otherwise leave it logged out until a reload.
 * The log out's answer is the same body as `me`, so it becomes the state without asking again.
 * A failed log out keeps the last state: the session may still be there, and the caller says so.
 */
export function useAuth(): Auth {
  const api = useAuthApi();
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const [loggingOut, setLoggingOut] = useState(false);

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

  const session = state.status === "ok" ? state.value.session : null;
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
    setLoggingOut(true);
    const result = await api.logout().catch(() => null);
    setLoggingOut(false);
    if (result?.kind !== "ok") return false;
    setState((prev) => ({
      status: "ok",
      value: {
        loginAvailable: prev.status === "ok" ? prev.value.loginAvailable : true,
        session: null,
      },
    }));
    return true;
  }, [api]);

  return { state, loggingOut, logOut };
}
