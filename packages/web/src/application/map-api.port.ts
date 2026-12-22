import type { SystemSearchResponse } from "@yomawari/shared/map";
import type { ApiResult } from "./api-result.port";

/** The map API as the screens need it. Implemented in infrastructure, given by a provider. */
export interface MapApi {
  searchSystems(text: string): Promise<ApiResult<SystemSearchResponse>>;
}
