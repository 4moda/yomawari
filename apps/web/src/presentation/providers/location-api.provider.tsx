import { createContext, useContext, type ReactNode } from "react";
import type { LocationApi } from "../../application/location-api.port";

const LocationApiContext = createContext<LocationApi | null>(null);

/** Gives every component below it the location API. main.tsx passes the HTTP client; specs a fake. */
export function LocationApiProvider({ api, children }: { api: LocationApi; children: ReactNode }) {
  return <LocationApiContext value={api}>{children}</LocationApiContext>;
}

/** The location API from the nearest LocationApiProvider. Throws without one. */
export function useLocationApi(): LocationApi {
  const api = useContext(LocationApiContext);
  if (api === null) throw new Error("useLocationApi needs a LocationApiProvider above it");
  return api;
}
