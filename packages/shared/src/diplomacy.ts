/**
 * Path of the sovereignty relations endpoint.
 * GET returns every system that holds sovereignty with its relation to the logged-in character
 * (`personalized: true`), or all `neutral` (`personalized: false`) when unauthenticated or when
 * ESI contacts cannot be loaded. Errors: ApiErrorResponse (api-error.ts).
 */
export const DIPLOMACY_SOVEREIGNTY_PATH = "/api/diplomacy/sovereignty";

/** Standing relation of a sovereignty holder to the viewer. */
export type DiplomacyRelation = "friendly" | "neutral" | "hostile";

/** Sovereignty standing relation for a single solar system. */
export interface SovereigntyRelationDto {
  readonly systemId: number;
  readonly relation: DiplomacyRelation;
}

/**
 * `GET ...?systemId=` answers with a `SovereigntyHolderResponse`: the alliance that holds one
 * system, by name. It needs no login.
 */
export const DIPLOMACY_HOLDER_PATH = "/api/diplomacy/sovereignty/holder";
export const DIPLOMACY_SYSTEM_ID_PARAM = "systemId";

export interface SovereigntyHolderDto {
  readonly allianceId: number;
  readonly name: string;
  readonly ticker: string;
}

export interface SovereigntyHolderResponse {
  /** Null when no alliance holds the system. */
  readonly holder: SovereigntyHolderDto | null;
}

/** Body of `GET /api/diplomacy/sovereignty`. */
export interface SovereigntyRelationsResponse {
  readonly systems: readonly SovereigntyRelationDto[];
  readonly personalized: boolean;
}
