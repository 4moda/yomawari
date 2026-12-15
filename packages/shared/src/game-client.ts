/**
 * Commands to the game client of the logged-in character (POST), and whether it is in the game
 * (GET). Not logged in is `unauthorized` (401); a `characterId` that is not the session's is
 * `forbidden` (403); a system that is not in the universe is `notFound` (404); when ESI (or the
 * token refresh) fails it is `unavailable` (503). Errors: ApiErrorResponse.
 */
export const GAME_ONLINE_PATH = "/api/v1/characters/:characterId/online-status";
/** POST a GameWaypointRequest: sets the autopilot's destination or adds a waypoint. */
export const GAME_WAYPOINT_PATH = "/api/v1/characters/:characterId/waypoints";
/** POST a GameInformationRequest: opens the system's information window in the game. */
export const GAME_INFORMATION_PATH = "/api/v1/characters/:characterId/information-windows";

export function gameOnlinePath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/online-status`;
}

export function gameWaypointPath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/waypoints`;
}

export function gameInformationPath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/information-windows`;
}

/** `destination` replaces the route; `waypoint` is added to its end. */
export const WAYPOINT_MODES = ["destination", "waypoint"] as const;
export type WaypointMode = (typeof WAYPOINT_MODES)[number];

export interface GameInformationRequest {
  /** Whose game client: nothing is sent when the session is another character's by now. */
  readonly characterId: number;
  readonly systemId: number;
}

export interface GameWaypointRequest extends GameInformationRequest {
  readonly mode: WaypointMode;
}

/**
 * `sent`: ESI took the command (it does not say whether the game showed it). `scopeMissing`: the
 * user logs in again to allow it. `unknown`: no answer in time, so the command may or may not have
 * reached the game, and the user checks there before sending it again.
 */
export interface GameCommandResponse {
  readonly status: "sent" | "scopeMissing" | "unknown";
}

/** `online` is null when it cannot be told: the scope is missing, or ESI did not answer. */
export interface GameOnlineResponse {
  readonly online: boolean | null;
}
