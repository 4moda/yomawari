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

/** Body of `GET /api/diplomacy/sovereignty`. */
export interface SovereigntyRelationsResponse {
  readonly systems: readonly SovereigntyRelationDto[];
  readonly personalized: boolean;
}
