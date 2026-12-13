import { REPORT_MINUTES_DEFAULT, type ReportMinutes } from "@yomawari/shared/settings";
import { useCurrentSettings } from "./use-current-settings.hook";

/**
 * How long enemy reports stay shown, in minutes: the logged-in character's setting. The default
 * while logged out, before the settings are read, and when they cannot be.
 */
export function useReportMinutes(characterId: number | null): ReportMinutes {
  return useCurrentSettings(characterId)?.reportMinutes ?? REPORT_MINUTES_DEFAULT;
}
