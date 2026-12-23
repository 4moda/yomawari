import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";

/** ESI scope for setting the autopilot's destination and waypoints. Writes to the game. */
export const ESI_SCOPE_WRITE_WAYPOINT = "esi-ui.write_waypoint.v1";
/** ESI scope for opening windows in the game. Writes to the game. */
export const ESI_SCOPE_OPEN_WINDOW = "esi-ui.open_window.v1";
/** ESI scope for reading whether a character is in the game. */
export const ESI_SCOPE_READ_ONLINE = "esi-location.read_online.v1";

/**
 * The running game of a character (ESI). The commands go to the character of the access token,
 * and only ever on the user's own action.
 */
export interface GameClient {
  /** `clearOthers`: the system becomes the only destination, else it is added to the route's end. */
  setWaypoint(systemId: SystemId, clearOthers: boolean, accessToken: string): Promise<void>;
  openInformation(systemId: SystemId, accessToken: string): Promise<void>;
  isOnline(characterId: CharacterId, accessToken: string): Promise<boolean>;
}

/** The systems a command may name. */
export interface KnownTargets {
  has(systemId: SystemId): Promise<boolean>;
}

export const GAME_CLIENT_TOKEN = createToken<GameClient>("gameClient.GameClient");
export const KNOWN_TARGETS_TOKEN = createToken<KnownTargets>("gameClient.KnownTargets");
