/**
 * Path of the sovereignty relations endpoint.
 * GET returns every system that holds sovereignty with its relation to the logged-in character
 * (`personalized: true`), or all `neutral` (`personalized: false`) when unauthenticated or when
 * ESI contacts cannot be loaded. Errors: ApiErrorResponse (api-error.ts).
 */
export const DIPLOMACY_SOVEREIGNTY_PATH = "/api/v1/sovereignties";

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
