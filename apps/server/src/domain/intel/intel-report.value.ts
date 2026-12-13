import type { CharacterId } from "../../shared-kernel/character-id.value";
import type { SystemId } from "../../shared-kernel/system-id.value";

/** A line of an intel channel. */
export interface IntelMessage {
  readonly time: Date;
  readonly speaker: string;
  readonly text: string;
}

/** `notVisible` (nv) is a sighting too: the enemy is there but cannot be seen. */
export type IntelStatus = "sighting" | "notVisible" | "clear";

/** The extra words of a report that are kept. */
export type IntelNote = "gate" | "camp" | "bubble" | "cyno" | "ess" | "spike" | "docked" | "dscan";

/** What one line says. The speaker is left out on purpose (docs/domain/contexts.md). */
export interface IntelReport<Pilot = string> {
  readonly time: Date;
  /** Null when the line names no system; it may continue the speaker's last report. */
  readonly systemId: SystemId | null;
  /** The other end of the gate the enemy is at ("on X gate"). */
  readonly gateSystemId: SystemId | null;
  readonly status: IntelStatus;
  /** Character names as written, until the report has a system: then the characters found. */
  readonly pilots: readonly Pilot[];
  /** One entry per ship written, so a type can repeat. */
  readonly shipTypeIds: readonly number[];
  /** The number of people written as "+N", "N+" or "xN"; null when none is. */
  readonly count: number | null;
  readonly notes: readonly IntelNote[];
}

/** A character a line names, found when the line came. */
export interface ReportedPilot {
  readonly id: CharacterId;
  /** As the game writes it. */
  readonly name: string;
}

/** A report whose system is known, after its speaker's last one was looked at. */
export type PlacedReport = IntelReport<ReportedPilot> & { readonly systemId: SystemId };

/**
 * The most ships (one entry each), names and people a report holds. Anyone in the channel can
 * write its lines, so without a bound "x999" lines joined together would fill the memory.
 */
export const REPORT_SHIPS_MAX = 500;
export const REPORT_PILOTS_MAX = 100;
export const REPORT_COUNT_MAX = 999;

/** The report cut to the bounds; what comes first is kept. Notes are a fixed set already. */
export function boundReport<T extends IntelReport<unknown>>(report: T): T {
  return {
    ...report,
    pilots: report.pilots.slice(0, REPORT_PILOTS_MAX),
    shipTypeIds: report.shipTypeIds.slice(0, REPORT_SHIPS_MAX),
    count: report.count === null ? null : Math.min(report.count, REPORT_COUNT_MAX),
  };
}

/** The reading of one line: a report, or why it is not one. */
export type IntelLine =
  | { readonly kind: "report"; readonly report: IntelReport }
  | { readonly kind: "system" | "killmail" | "question" | "chat" };
