import { createContext, useContext, type ReactNode } from "react";
import type { IntelApi } from "../../application/intel-api.port";

const IntelApiContext = createContext<IntelApi | null>(null);

/** Gives every component below it the intel API. main.tsx passes the HTTP client; specs a fake. */
export function IntelApiProvider({ api, children }: { api: IntelApi; children: ReactNode }) {
  return <IntelApiContext value={api}>{children}</IntelApiContext>;
}

/** The intel API from the nearest IntelApiProvider. Throws without one. */
export function useIntelApi(): IntelApi {
  const api = useContext(IntelApiContext);
  if (api === null) throw new Error("useIntelApi needs an IntelApiProvider above it");
  return api;
}
