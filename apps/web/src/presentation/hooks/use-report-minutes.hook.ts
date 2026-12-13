import { REPORT_MINUTES_DEFAULT, type ReportMinutes } from "@yomawari/shared/settings";
import { useCurrentSettings } from "./use-current-settings.hook";

/**
 * How long enemy reports stay shown, in minutes: the logged-in character's setting. The default
 * while logged out, and until the settings are read.
 */
export function useReportMinutes(characterId: number | null): ReportMinutes {
  return useCurrentSettings(characterId).settings?.reportMinutes ?? REPORT_MINUTES_DEFAULT;
}
