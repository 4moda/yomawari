import type { PlacedReport } from "./intel-report.value";

// The reports an owner can be shown (docs/domain/contexts.md).

/** The longest a report can be shown: the longest choice of the report duration setting. */
export const REPORT_KEPT_MS = 30 * 60_000;
/** The most reports kept for one owner; the ones added first go first. */
export const REPORTS_KEPT_MAX = 500;

/** Who may read a report: for now only the owner who sent its lines. */
export type SharingScope = "private";

export interface KeptReport {
  readonly report: PlacedReport;
  readonly scope: SharingScope;
}

/**
 * The reports after `report` is added. A "clr" removes what was seen in its system up to its time,
 * and stays itself, so that older sightings from elsewhere (killmails) can be dropped too. A
 * report older than its system's "clr" (a line that came late) is not added. `extended` is the
 * report that `report` was made from by adding a line to it, and is replaced. Reports too old to
 * be shown are dropped.
 */
export function keepReport(
  kept: readonly KeptReport[],
  report: PlacedReport,
  extended: PlacedReport | null,
  now: Date,
): KeptReport[] {
  const oldest = new Date(now.getTime() - REPORT_KEPT_MS);
  const current = reportsSince(kept, oldest);
  const cleared = current.some(
    ({ report: other }) =>
      other.status === "clear" && other.systemId === report.systemId && other.time > report.time,
  );
  if (cleared) return current;
  const clears = (other: PlacedReport) =>
    report.status === "clear" && other.systemId === report.systemId && other.time <= report.time;
  const rest = current.filter(({ report: other }) => other !== extended && !clears(other));
  const added: KeptReport = { report, scope: "private" };
  return reportsSince([...rest, added], oldest).slice(-REPORTS_KEPT_MAX);
}

/** The reports of lines written after `since`. */
export function reportsSince(kept: readonly KeptReport[], since: Date): KeptReport[] {
  return kept.filter(({ report }) => report.time > since);
}
