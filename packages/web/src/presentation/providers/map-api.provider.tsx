import { createContext, useContext, type ReactNode } from "react";
import type { MapApi } from "../../application/map-api.port";

const MapApiContext = createContext<MapApi | null>(null);

/** Gives every component below it the map API. main.tsx passes the HTTP client; specs a fake. */
export function MapApiProvider({ api, children }: { api: MapApi; children: ReactNode }) {
  return <MapApiContext value={api}>{children}</MapApiContext>;
}

/** The map API from the nearest MapApiProvider. Throws without one. */
export function useMapApi(): MapApi {
  const api = useContext(MapApiContext);
  if (api === null) throw new Error("useMapApi needs a MapApiProvider above it");
  return api;
}
