import { keepReport, type KeptReport } from "./intel-board.service";
import { continueReport } from "./intel-continuation.service";
import type { IntelReport, PlacedReport, ReportedPilot } from "./intel-report.value";

/** Resolve a line against the speaker's previous report and the current board. */
export function prepareReport(
  line: IntelReport,
  previous: PlacedReport | null,
  kept: readonly KeptReport[],
  characters: ReadonlyMap<string, ReportedPilot>,
): { report: PlacedReport; extended: PlacedReport | null; updateSpeaker: boolean } | null {
  const adds = line.systemId === null && line.status !== "clear";
  if (adds && previous !== null && !kept.some((other) => other.report === previous)) return null;
  const report = continueReport(previous, {
    ...line,
    pilots: line.pilots.flatMap((name) => characters.get(name.toLowerCase()) ?? []),
  });
  if (report === null) return null;
  return {
    report,
    extended: adds ? previous : null,
    updateSpeaker: previous === null || report.time >= previous.time,
  };
}

/** Apply an accepted report using the adapter's observation time. */
export function applyReport(
  kept: readonly KeptReport[],
  prepared: NonNullable<ReturnType<typeof prepareReport>>,
  now: Date,
): KeptReport[] {
  return keepReport(kept, prepared.report, prepared.extended, now);
}
