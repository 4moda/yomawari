import type { JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import type { ApiResult } from "./map-api.port";

/** The Ansiblex jump bridge API as the universe map needs it. Implemented in infrastructure. */
export interface JumpBridgesApi {
  /** Reads the logged-in character's registered jump bridges (an empty list when none). */
  get(characterId: number): Promise<ApiResult<JumpBridgesResponse>>;
  /** Fetches and saves the character's verified Ansiblex links on explicit request. */
  sync?(characterId: number): Promise<ApiResult<JumpBridgesResponse>>;
}
