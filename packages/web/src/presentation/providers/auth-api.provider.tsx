import { createContext, useContext, type ReactNode } from "react";
import type { AuthApi } from "../../application/auth-api.port";
import { useAuthState, type Auth } from "../hooks/use-auth.hook";

const AuthContext = createContext<Auth | null>(null);

/** One login state for the map, settings, and their portals. */
export function AuthApiProvider({ api, children }: { api: AuthApi; children: ReactNode }) {
  const auth = useAuthState(api);
  return <AuthContext value={auth}>{children}</AuthContext>;
}

/** The login state from the nearest AuthApiProvider. Throws without one. */
export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (auth === null) throw new Error("useAuth needs an AuthApiProvider above it");
  return auth;
}
