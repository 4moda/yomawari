import type {
  SovereigntyHolderResponse,
  SovereigntyRelationsResponse,
} from "@yomawari/shared/diplomacy";
import type { ApiResult } from "./api-result.port";

/** The diplomacy API as the universe map needs it. Implemented in infrastructure. */
export interface DiplomacyApi {
  /** Reads sovereignty standing relations for all sovereignty-holding systems. */
  sovereignty(): Promise<ApiResult<SovereigntyRelationsResponse>>;
  /** Reads the alliance that holds one system. */
  holder(systemId: number): Promise<ApiResult<SovereigntyHolderResponse>>;
}
