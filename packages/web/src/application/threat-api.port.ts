import type { GangsResponse } from "@yomawari/shared/threat";
import type { ApiResult } from "./api-result.port";

/** The threat gangs API as the universe map needs it. Implemented in infrastructure. */
export interface ThreatApi {
  /** Reads currently active gangs detected within the memory window. */
  gangs(characterId?: number): Promise<ApiResult<GangsResponse>>;
}
