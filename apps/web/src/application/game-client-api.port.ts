import type {
  GameCommandResponse,
  GameInformationRequest,
  GameOnlineResponse,
  GameWaypointRequest,
} from "@yomawari/shared/game-client";
import type { ApiResult } from "./map-api.port";

/** The game client API as the system menu needs it. Implemented in infrastructure. */
export interface GameClientApi {
  /** Whether the logged-in character is in the game. */
  online(characterId: number): Promise<ApiResult<GameOnlineResponse>>;
  setWaypoint(request: GameWaypointRequest): Promise<ApiResult<GameCommandResponse>>;
  showInformation(request: GameInformationRequest): Promise<ApiResult<GameCommandResponse>>;
}
