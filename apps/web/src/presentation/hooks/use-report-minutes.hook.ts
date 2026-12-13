import { REPORT_MINUTES_DEFAULT, type ReportMinutes } from "@yomawari/shared/settings";
import { useEffect, useState } from "react";
import { useSavedSettings, useSettingsApi } from "../providers/settings-api.provider";

/**
 * How long enemy reports stay shown, in minutes: the logged-in character's setting. The default
 * while logged out, before the settings are read, and when they cannot be.
 */
export function useReportMinutes(characterId: number | null): ReportMinutes {
  const api = useSettingsApi();
  const { saved } = useSavedSettings();
  const [read, setRead] = useState<{ characterId: number; minutes: ReportMinutes } | null>(null);

  useEffect(() => {
    if (characterId === null) return;
    let current = true;
    void api
      .get()
      .catch(() => null)
      .then((result) => {
        if (current && result?.kind === "ok") {
          setRead({ characterId, minutes: result.value.reportMinutes });
        }
      });
    return () => {
      current = false;
    };
  }, [api, characterId]);

  if (characterId === null) return REPORT_MINUTES_DEFAULT;
  if (saved !== null) return saved.reportMinutes;
  return read?.characterId === characterId ? read.minutes : REPORT_MINUTES_DEFAULT;
}
