/**
 * Path of the player location endpoint.
 * GET returns where the logged-in character is now. Not logged in is `unauthorized` (401); when
 * ESI (or the token refresh) fails it is `unavailable` (503). Errors: ApiErrorResponse.
 * ESI updates the location about every 5 seconds, so polling more often gains nothing.
 */
export const LOCATION_PATH = "/api/v1/characters/:characterId/location";

export function locationPath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/location`;
}

/**
 * Body of `GET /api/location`. `scopeMissing`: ESI cannot be asked until the user logs in again,
 * because the login did not grant `esi-location.read_location.v1` (a session from before the server
 * asked for it), or there is no usable refresh token (none given, or CCP revoked it).
 */
export type PlayerLocationResponse =
  { readonly status: "located"; readonly systemId: number } | { readonly status: "scopeMissing" };
