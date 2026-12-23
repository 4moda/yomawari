import type {
  SovereigntyHolderResponse,
  SovereigntyRelationsResponse,
} from "@yomawari/shared/diplomacy";
import type { ApiResult } from "./api-result.port";

/** The diplomacy API as the universe map needs it. Implemented in infrastructure. */
export interface DiplomacyApi {
  /** Tells when the character's standing is read or lost: the relations are then asked for again. */
  readonly subscribeToStanding?: (listener: () => void) => () => void;
  readonly getStandingRevision?: () => number;
  /**
   * The relation of `characterId` to the holder of every held system. While the character's standing
   * is not known, every relation is neutral and `personalized` is false.
   */
  sovereignty(characterId: number | null): Promise<ApiResult<SovereigntyRelationsResponse>>;
  /** Reads the alliance that holds one system. */
  holder(systemId: number): Promise<ApiResult<SovereigntyHolderResponse>>;
}
