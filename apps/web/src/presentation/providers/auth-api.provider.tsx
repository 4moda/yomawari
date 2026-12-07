import { createContext, useContext, type ReactNode } from "react";
import type { AuthApi } from "../../application/auth-api.port";

const AuthApiContext = createContext<AuthApi | null>(null);

/** Gives every component below it the login API. main.tsx passes the HTTP client; specs a fake. */
export function AuthApiProvider({ api, children }: { api: AuthApi; children: ReactNode }) {
  return <AuthApiContext value={api}>{children}</AuthApiContext>;
}

/** The login API from the nearest AuthApiProvider. Throws without one. */
export function useAuthApi(): AuthApi {
  const api = useContext(AuthApiContext);
  if (api === null) throw new Error("useAuthApi needs an AuthApiProvider above it");
  return api;
}
