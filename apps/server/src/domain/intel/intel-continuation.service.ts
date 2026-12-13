import {
  boundReport,
  type IntelReport,
  type PlacedReport,
  type ReportedPilot,
} from "./intel-report.value";

// The rules are in docs/domain/intel-grammar.md.

/** How long after a report its speaker's lines without a system still add to it. */
export const CONTINUATION_WINDOW_MS = 60_000;
/** How long after a report its speaker's "clr" without a system still clears that system. */
export const CLEAR_WINDOW_MS = 30 * 60_000;

const isPlaced = (report: IntelReport<ReportedPilot>): report is PlacedReport =>
  report.systemId !== null;

/**
 * The report a line stands for, after the same speaker's last one in the same channel: the line's
 * own report when it names a system, the last one with the line added or cleared when it does not,
 * and null when there is nothing it can belong to.
 */
export function continueReport(
  previous: PlacedReport | null,
  line: IntelReport<ReportedPilot>,
): PlacedReport | null {
  if (isPlaced(line)) return line;
  if (previous === null) return null;
  const elapsed = line.time.getTime() - previous.time.getTime();
  if (elapsed < 0) return null;
  if (line.status === "clear") {
    return elapsed <= CLEAR_WINDOW_MS ? { ...line, systemId: previous.systemId } : null;
  }
  if (elapsed > CONTINUATION_WINDOW_MS || previous.status === "clear") return null;
  return boundReport({
    time: line.time,
    systemId: previous.systemId,
    gateSystemId: line.gateSystemId ?? previous.gateSystemId,
    status: [previous.status, line.status].includes("notVisible") ? "notVisible" : "sighting",
    pilots: [...new Map([...previous.pilots, ...line.pilots].map((p) => [p.id, p])).values()],
    shipTypeIds: [...previous.shipTypeIds, ...line.shipTypeIds],
    count:
      previous.count === null && line.count === null
        ? null
        : (previous.count ?? 0) + (line.count ?? 0),
    notes: [...new Set([...previous.notes, ...line.notes])],
  });
}
