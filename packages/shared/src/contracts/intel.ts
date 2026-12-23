/** `notVisible` (nv) is a sighting too: the enemy is there but cannot be seen. */
export type IntelStatusDto = "sighting" | "notVisible" | "clear";

export type IntelNoteDto =
  "gate" | "camp" | "bubble" | "cyno" | "ess" | "spike" | "docked" | "dscan";

export interface IntelPilotDto {
  readonly characterId: number;
  readonly name: string;
  readonly corporationId: number | null;
  readonly corporationName: string | null;
  readonly allianceId: number | null;
  readonly allianceName: string | null;
  /** The alliance's, else the corporation's; null while not known. */
  readonly ticker: string | null;
  /** The viewer's friend (own corporation or alliance, or a positive contact): not an enemy. */
  readonly friendly: boolean;
}

export interface IntelShipDto {
  readonly shipTypeId: number;
  /** The ship's class (an SDE group id). */
  readonly shipGroupId: number | null;
  readonly shipName: string | null;
  readonly count: number;
}

/**
 * What a line, or a few lines of one speaker, said. Who wrote them is not told. A report with the
 * status "clear" means that whatever was seen in the system before `reportedAt` is gone, killmails
 * included; the reader has already removed the intel it clears.
 */
export interface IntelReportDto {
  readonly systemId: number;
  /** The other end of the gate the enemy is at. */
  readonly gateSystemId: number | null;
  /** When the (last) line was written, UTC ISO 8601. */
  readonly reportedAt: string;
  readonly status: IntelStatusDto;
  readonly pilots: readonly IntelPilotDto[];
  readonly ships: readonly IntelShipDto[];
  /** The number of people written as "+N" or "xN"; null when none is. */
  readonly count: number | null;
  readonly notes: readonly IntelNoteDto[];
}

/** The reports of the last minutes, as the browser reads them from the logs. */
export interface IntelReportsResponse {
  /** Newest first. */
  readonly reports: readonly IntelReportDto[];
  /** False when friends may show as enemies: contacts or an affiliation could not be read. */
  readonly personalized: boolean;
  /** UTC ISO 8601 time of this answer: ages are counted from it, not from the browser's clock. */
  readonly observedAt: string;
}
