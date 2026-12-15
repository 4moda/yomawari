import { useCallback, useEffect, useState } from "react";
import type { AuthMeResponse } from "@yomawari/shared/auth";
import { useAuthApi } from "../providers/auth-api.provider";

/** The wait before asking who is logged in again after a failure; it doubles each time. */
export const AUTH_RETRY_MS = 1_000;
/** The longest wait between two tries. */
export const AUTH_RETRY_MAX_MS = 60_000;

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
        setState({ status: "ok", value: result.value });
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
