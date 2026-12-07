import { useCallback, useEffect, useState } from "react";
import type { AuthMeResponse } from "@yomawari/shared/auth";
import { useAuthApi } from "../providers/auth-api.provider";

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
 * Who is logged in, loaded once from the AuthApiProvider, and the log out.
 * The log out's answer is the same body as `me`, so it becomes the state without asking again.
 * A failed log out keeps the last state: the session may still be there, and the caller says so.
 */
export function useAuth(): Auth {
  const api = useAuthApi();
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let current = true;
    void api
      .me()
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        setState(
          result?.kind === "ok" ? { status: "ok", value: result.value } : { status: "error" },
        );
      });
    return () => {
      current = false;
    };
  }, [api]);

  const logOut = useCallback(async () => {
    setLoggingOut(true);
    const result = await api.logout().catch(() => null);
    setLoggingOut(false);
    if (result?.kind !== "ok") return false;
    setState({ status: "ok", value: result.value });
    return true;
  }, [api]);

  return { state, loggingOut, logOut };
}
