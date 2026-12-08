import type { JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import type { ApiResult } from "./map-api.port";

/** The Ansiblex jump bridge API as the universe map needs it. Implemented in infrastructure. */
export interface JumpBridgesApi {
  /** Reads the logged-in user's registered jump bridges (an empty list when none). */
  get(): Promise<ApiResult<JumpBridgesResponse>>;
}
