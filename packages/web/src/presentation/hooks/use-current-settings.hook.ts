import type { SettingsDto } from "@yomawari/shared/settings";
import { useCallback, useEffect } from "react";
import { useSavedSettings } from "../providers/settings-api.provider";

export interface CurrentSettings {
  readonly settings: SettingsDto | null;
  readonly reload: () => Promise<SettingsDto | null>;
}

/** Active consumers share a single settings snapshot and revalidation per tab. */
export function useCurrentSettings(enabled = true): CurrentSettings {
  const { current, reload, watch } = useSavedSettings();
  useEffect(() => {
    if (enabled) return watch();
  }, [enabled, watch]);
  const read = useCallback(() => (enabled ? reload() : Promise.resolve(null)), [enabled, reload]);
  return { settings: enabled ? current : null, reload: read };
}
