import type { PlayerLocationResponse } from "@yomawari/shared/location";
import type { ApiResult } from "./map-api.port";

/** The player location API as the universe map needs it. Implemented in infrastructure. */
export interface LocationApi {
  /** Where the logged-in character is now. */
  current(characterId: number): Promise<ApiResult<PlayerLocationResponse>>;
}
