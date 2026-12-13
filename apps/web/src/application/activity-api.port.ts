import type {
  RecentKillsResponse,
  SystemActivityResponse,
  SystemKillsResponse,
} from "@yomawari/shared/activity";
import type { ReportMinutes } from "@yomawari/shared/settings";
import type { ApiResult } from "./map-api.port";

/** The activity API as the universe map and the system panel need it. Implemented in infrastructure. */
export interface ActivityApi {
  /** Reads aggregated per-system activity counts (1h ESI stats + recent kills). */
  systems(): Promise<ApiResult<SystemActivityResponse>>;
  /** Reads who was seen where in the last `minutes`. */
  recentKills(minutes: ReportMinutes): Promise<ApiResult<RecentKillsResponse>>;
  /** Reads one system's latest killmails, newest first. */
  systemKills(systemId: number): Promise<ApiResult<SystemKillsResponse>>;
}
