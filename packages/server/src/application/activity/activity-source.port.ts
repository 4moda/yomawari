import { createToken } from "../../di/token";
import type { SystemActivity } from "@yomawari/shared/domain/activity/system-activity.value";

/** Reads 1-hour solar system activity counts from an external source (ESI). */
export interface ActivitySource {
  fetchSystemActivity(): Promise<readonly SystemActivity[]>;
}

export const ACTIVITY_SOURCE_TOKEN = createToken<ActivitySource>("activity.ActivitySource");
