import type { SettingsDto } from "@yomawari/shared/settings";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { SettingsApi } from "../../application/settings-api.port";

const SettingsApiContext = createContext<SettingsApi | null>(null);

interface SavedSettings {
  /** The settings last saved in this page; null before any save. */
  readonly saved: SettingsDto | null;
  readonly publish: (settings: SettingsDto) => void;
}

const SavedSettingsContext = createContext<SavedSettings | null>(null);

/**
 * Gives every component below it the settings API (main.tsx passes the HTTP client; specs a fake),
 * and tells them of a save, so that the map follows the settings page without a reload.
 */
export function SettingsApiProvider({ api, children }: { api: SettingsApi; children: ReactNode }) {
  const [saved, publish] = useState<SettingsDto | null>(null);
  const value = useMemo(() => ({ saved, publish }), [saved]);
  return (
    <SettingsApiContext value={api}>
      <SavedSettingsContext value={value}>{children}</SavedSettingsContext>
    </SettingsApiContext>
  );
}

/** What was saved last, and how to tell of a save. Throws without a SettingsApiProvider. */
export function useSavedSettings(): SavedSettings {
  const saved = useContext(SavedSettingsContext);
  if (saved === null) throw new Error("useSavedSettings needs a SettingsApiProvider above it");
  return saved;
}

/** The settings API from the nearest SettingsApiProvider. Throws without one. */
export function useSettingsApi(): SettingsApi {
  const api = useContext(SettingsApiContext);
  if (api === null) throw new Error("useSettingsApi needs a SettingsApiProvider above it");
  return api;
}
