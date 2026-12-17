import { createContext, useContext, type ReactNode } from "react";
import type { ThreatApi } from "../../application/threat-api.port";

const ThreatApiContext = createContext<ThreatApi | null>(null);

/** Gives every component below it the threat gangs API. main.tsx passes the HTTP client; specs a fake. */
export function ThreatApiProvider({ api, children }: { api: ThreatApi; children: ReactNode }) {
  return <ThreatApiContext value={api}>{children}</ThreatApiContext>;
}

/** The threat gangs API from the nearest ThreatApiProvider. Throws without one. */
export function useThreatApi(): ThreatApi {
  const api = useContext(ThreatApiContext);
  if (api === null) throw new Error("useThreatApi needs a ThreatApiProvider above it");
  return api;
}
