import type { SystemActivityResponse } from "@yomawari/shared/activity";
import type { ApiResult } from "./map-api.port";

/** The activity API as the universe map needs it. Implemented in infrastructure. */
export interface ActivityApi {
  /** Reads aggregated per-system activity counts (1h ESI stats + recent kills). */
  systems(): Promise<ApiResult<SystemActivityResponse>>;
}
