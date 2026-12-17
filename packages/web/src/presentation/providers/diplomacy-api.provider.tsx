import { createContext, useContext, type ReactNode } from "react";
import type { DiplomacyApi } from "../../application/diplomacy-api.port";

const DiplomacyApiContext = createContext<DiplomacyApi | null>(null);

/** Gives every component below it the diplomacy API. main.tsx passes the HTTP client; specs a fake. */
export function DiplomacyApiProvider({
  api,
  children,
}: {
  api: DiplomacyApi;
  children: ReactNode;
}) {
  return <DiplomacyApiContext value={api}>{children}</DiplomacyApiContext>;
}

/** The diplomacy API from the nearest DiplomacyApiProvider. Throws without one. */
export function useDiplomacyApi(): DiplomacyApi {
  const api = useContext(DiplomacyApiContext);
  if (api === null) throw new Error("useDiplomacyApi needs a DiplomacyApiProvider above it");
  return api;
}
