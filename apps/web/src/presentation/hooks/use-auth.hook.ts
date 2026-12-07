import { useCallback, useEffect, useState } from "react";
import type { AuthMeResponse } from "@yomawari/shared/auth";
import { useAuthApi } from "../providers/auth-api.provider";

export type AuthState =
  | { readonly status: "loading" }
  | { readonly status: "ok"; readonly value: AuthMeResponse }
  | { readonly status: "error" };

/**
 * Who is logged in, loaded once from the AuthApiProvider, and a log out that asks again after.
 * While it asks again the last answer stays, so the header does not flicker.
 */
export function useAuth(): { state: AuthState; logOut: () => Promise<void> } {
  const api = useAuthApi();
  const [state, setState] = useState<AuthState>({ status: "loading" });
  // Counts the loads: a log out raises it, which asks the server again.
  const [load, setLoad] = useState(0);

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
  }, [api, load]);

  const logOut = useCallback(async () => {
    // A failed log out is not shown: asking again shows whether the session is still there.
    await api.logout().catch(() => null);
    setLoad((n) => n + 1);
  }, [api]);

  return { state, logOut };
}
