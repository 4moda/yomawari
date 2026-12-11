/**
 * Path of the player location endpoint.
 * GET returns where the logged-in character is now. Not logged in is `unauthorized` (401); when
 * ESI (or the token refresh) fails it is `unavailable` (503). Errors: ApiErrorResponse.
 * ESI updates the location about every 5 seconds, so polling more often gains nothing.
 */
export const LOCATION_PATH = "/api/location";

/**
 * Body of `GET /api/location`. `scopeMissing`: the login did not grant
 * `esi-location.read_location.v1` (or gave no refresh token), so the user has to log in again
 * after the scope is added to the server's settings.
 */
export type PlayerLocationResponse =
  { readonly status: "located"; readonly systemId: number } | { readonly status: "scopeMissing" };
