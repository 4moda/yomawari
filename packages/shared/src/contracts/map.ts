/**
 * Path of the neighbourhood map: the systems within N jumps of one system.
 * Query: `system` (system id, required), `jumps` (0 to NEIGHBORHOOD_MAX_JUMPS, default
 * NEIGHBORHOOD_DEFAULT_JUMPS), `jumpBridges` (`true` or `false`, default `true`).
 * Errors: ApiErrorResponse (api-error.ts).
 */
export const NEIGHBORHOOD_PATH = "/api/v1/systems/:systemId/neighborhood";

export function neighborhoodPath(systemId: number): string {
  return `/api/v1/systems/${String(systemId)}/neighborhood`;
}

/** The most jumps a neighbourhood may reach. From Jita, 10 jumps is 381 systems (SDE build 3772124). */
export const NEIGHBORHOOD_MAX_JUMPS = 10;

/** Used when the query has no `jumps`; the web starts with it too. */
export const NEIGHBORHOOD_DEFAULT_JUMPS = 3;

/** The controller fails to compile if the domain adds a value; remove values here by hand. */
export type SecurityBand = "high" | "low" | "null" | "wormhole";
export type ConnectionKind = "stargate" | "jumpBridge";

export interface NeighborhoodResponseSystem {
  readonly id: number;
  /** The SDE English name; never translated. */
  readonly name: string;
  /** The raw SDE value, -1.0 to 1.0. Format it by the rules in docs/domain/contexts.md. */
  readonly securityStatus: number;
  readonly securityBand: SecurityBand;
  /** Jumps from the start system (0 for the start). */
  readonly distance: number;
  /** The place in `box`, to 0.1 (y grows downwards, as in SVG); null without one (J-space). */
  readonly point: { readonly x: number; readonly y: number } | null;
}

/** A two-way connection, listed once per pair and kind, smaller id first. */
export interface NeighborhoodResponseConnection {
  readonly from: number;
  readonly to: number;
  readonly kind: ConnectionKind;
}

export interface NeighborhoodResponse {
  readonly start: number;
  /** The logical box of the points; use it as the SVG `viewBox` ("0 0 width height"). */
  readonly box: { readonly width: number; readonly height: number };
  /** Sorted by distance, then by id; the start comes first. */
  readonly systems: readonly NeighborhoodResponseSystem[];
  readonly connections: readonly NeighborhoodResponseConnection[];
  /** The SDE build the map was made from. */
  readonly sdeBuildNumber: number;
}

/**
 * Path of the system name search. Query: `name`, at least SYSTEM_SEARCH_MIN_LENGTH characters
 * after trimming (shorter is badRequest). Errors: ApiErrorResponse (api-error.ts).
 */
export const SYSTEM_SEARCH_PATH = "/api/v1/systems";
/** Query parameter of `SYSTEM_SEARCH_PATH`. */
export const SYSTEM_SEARCH_NAME_PARAM = "name";

/** A shorter `name` would match too much of the map to be useful. */
export const SYSTEM_SEARCH_MIN_LENGTH = 2;

/** The most systems one search returns. */
export const SYSTEM_SEARCH_MAX_RESULTS = 10;

export interface SystemSearchResponseSystem {
  readonly id: number;
  /** The SDE English name; never translated. */
  readonly name: string;
  /** The raw SDE value, -1.0 to 1.0. Format it by the rules in docs/domain/contexts.md. */
  readonly securityStatus: number;
  readonly securityBand: SecurityBand;
}

export interface SystemSearchResponse {
  /**
   * Names matching `name` without regard to case: names that start with it first, then names that
   * contain it; each group sorted by name. At most SYSTEM_SEARCH_MAX_RESULTS; may be empty.
   */
  readonly systemMatches: readonly SystemSearchResponseSystem[];
}
