import { createContext, useContext, type ReactNode } from "react";
import type { LocalApi } from "../../application/local-api.port";

const LocalApiContext = createContext<LocalApi | null>(null);

/** Gives every component below it the local analysis API. main.tsx passes the HTTP client; specs a fake. */
export function LocalApiProvider({ api, children }: { api: LocalApi; children: ReactNode }) {
  return <LocalApiContext value={api}>{children}</LocalApiContext>;
}

/** The local analysis API from the nearest LocalApiProvider. Throws without one. */
export function useLocalApi(): LocalApi {
  const api = useContext(LocalApiContext);
  if (api === null) throw new Error("useLocalApi needs a LocalApiProvider above it");
  return api;
}
