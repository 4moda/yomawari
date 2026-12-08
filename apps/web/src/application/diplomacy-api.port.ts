import type { SovereigntyRelationsResponse } from "@yomawari/shared/diplomacy";
import type { ApiResult } from "./map-api.port";

/** The diplomacy API as the universe map needs it. Implemented in infrastructure. */
export interface DiplomacyApi {
  /** Reads sovereignty standing relations for all sovereignty-holding systems. */
  sovereignty(): Promise<ApiResult<SovereigntyRelationsResponse>>;
}
