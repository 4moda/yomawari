import type { SovereigntyInput } from "../domain/diplomacy/sovereignty.entity";

/** Who holds which system: a static file, the same for everyone (docs/cloud/architecture.md). */
export const SOVEREIGNTY_FILE_PATH = "/data/sovereignty.json";

/** A change that would break a reader raises it and also renames the file (ADR 0007). */
export const SOVEREIGNTY_FORMAT_VERSION = 1;

export interface SovereigntyFile {
  readonly formatVersion: typeof SOVEREIGNTY_FORMAT_VERSION;
  /** Only the systems with a holder, sorted by `systemId`. */
  readonly sovereignties: readonly SovereigntyInput[];
}

/** Standing relation of a sovereignty holder to the viewer. */
export type DiplomacyRelation = "friendly" | "neutral" | "hostile";

/** Sovereignty standing relation for a single solar system. */
export interface SovereigntyRelationDto {
  readonly systemId: number;
  readonly relation: DiplomacyRelation;
}

/** The alliance that holds a system. */
export interface SovereigntyHolderDto {
  readonly allianceId: number;
  readonly name: string;
  readonly ticker: string;
}

export interface SovereigntyHolderResponse {
  /** Null when no alliance holds the system. */
  readonly holder: SovereigntyHolderDto | null;
}

/** The relation of every system that has a sovereignty holder. */
export interface SovereigntyRelationsResponse {
  readonly systems: readonly SovereigntyRelationDto[];
  readonly personalized: boolean;
}
