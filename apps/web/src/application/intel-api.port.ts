import type { IntelReportsResponse } from "@yomawari/shared/intel";
import type { ReportMinutes } from "@yomawari/shared/settings";
import type { ApiResult } from "./map-api.port";

/** The reports of the logged-in character's intel lines. Implemented in infrastructure. */
export interface IntelApi {
  /** Reads the reports of the last `minutes`. */
  reports(minutes: ReportMinutes, characterId?: number): Promise<ApiResult<IntelReportsResponse>>;
}
