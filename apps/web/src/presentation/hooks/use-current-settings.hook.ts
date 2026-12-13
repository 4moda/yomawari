import type { SettingsDto } from "@yomawari/shared/settings";
import { useEffect, useState } from "react";
import { useSavedSettings, useSettingsApi } from "../providers/settings-api.provider";

/**
 * The logged-in character's settings, following a save on the settings page. Null while logged
 * out, before they are read, and when they cannot be.
 */
export function useCurrentSettings(characterId: number | null): SettingsDto | null {
  const api = useSettingsApi();
  const { saved } = useSavedSettings();
  const [read, setRead] = useState<{ characterId: number; settings: SettingsDto } | null>(null);

  useEffect(() => {
    if (characterId === null) return;
    let current = true;
    void api
      .get()
      .catch(() => null)
      .then((result) => {
        if (current && result?.kind === "ok") {
          setRead({ characterId, settings: result.value });
        }
      });
    return () => {
      current = false;
    };
  }, [api, characterId]);

  if (characterId === null) return null;
  if (saved !== null) return saved;
  return read?.characterId === characterId ? read.settings : null;
}
