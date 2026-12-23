import { useMemo, useState } from "react";
import { mergeReports } from "../../domain/intel-merge.service";
import { currentReports, shareReports } from "../../domain/report.value";
import type { Intel } from "./use-intel-reports.hook";
import type { Reports } from "./use-kill-reports.hook";

/**
 * The kill reports with intel merged in: what the map, the panel and the feed show. A report that
 * says the same as before stays the same object, so that it is not drawn again. Without intel
 * (logged out) they are the kill reports themselves.
 */
export function useMapReports(kills: Reports, intel: Intel | null): Reports {
  const now = Math.max(kills.now, intel?.now ?? 0);
  const merged = useMemo(
    () =>
      intel === null
        ? kills.reports
        : currentReports(
            mergeReports(kills.reports, intel.lines, intel.seen, {
              now,
              confirmedLosses: kills.records,
            }),
            now,
            kills.minutes,
          ),
    [kills.reports, kills.records, kills.minutes, intel, now],
  );
  // Set while rendering, not in an effect (react.dev: "You might not need an effect").
  const [shared, setShared] = useState(merged);
  const reports = shareReports(shared, merged);
  if (reports !== shared) setShared(reports);

  return useMemo(() => {
    if (intel === null) return kills;
    const read = intel.loaded && !intel.failed;
    const friendsMissed = intel.loaded && !intel.personalized;
    return {
      // Killmail alert links still refer to the individual kills after intel is merged in.
      ...kills,
      reports,
      now,
      complete: kills.complete && read,
      contactsMissing: kills.contactsMissing || friendsMissed,
      // Intel can answer before the kill reports, which bring the contacts, have started.
      contactsLoading: kills.contactsLoading || (friendsMissed && !kills.loaded && !kills.failed),
      personalized: kills.personalized && !friendsMissed,
      intelFailed: intel.failed,
      intelPending: !intel.loaded && !intel.failed,
    };
  }, [kills, intel, reports, now]);
}
