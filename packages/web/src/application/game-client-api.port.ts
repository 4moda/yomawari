import type {
  GameCommandResponse,
  GameInformationRequest,
  GameOnlineResponse,
  GameWaypointRequest,
} from "@yomawari/shared/game-client";
import type { ApiResult } from "./api-result.port";

/** The game client API as the system menu needs it. Implemented in infrastructure. */
export interface GameClientApi {
  /** Whether the logged-in character is in the game. */
  online(characterId: number): Promise<ApiResult<GameOnlineResponse>>;
  setWaypoint(
    characterId: number,
    request: GameWaypointRequest,
  ): Promise<ApiResult<GameCommandResponse>>;
  showInformation(
    characterId: number,
    request: GameInformationRequest,
  ): Promise<ApiResult<GameCommandResponse>>;
}
