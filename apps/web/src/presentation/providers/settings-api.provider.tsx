import { createContext, useContext, type ReactNode } from "react";
import type { SettingsApi } from "../../application/settings-api.port";

const SettingsApiContext = createContext<SettingsApi | null>(null);

/** Gives every component below it the settings API. main.tsx passes the HTTP client; specs a fake. */
export function SettingsApiProvider({ api, children }: { api: SettingsApi; children: ReactNode }) {
  return <SettingsApiContext value={api}>{children}</SettingsApiContext>;
}

/** The settings API from the nearest SettingsApiProvider. Throws without one. */
export function useSettingsApi(): SettingsApi {
  const api = useContext(SettingsApiContext);
  if (api === null) throw new Error("useSettingsApi needs a SettingsApiProvider above it");
  return api;
}
