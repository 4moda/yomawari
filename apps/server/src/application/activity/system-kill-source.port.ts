import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { Killmail } from "@yomawari/domain/activity/killmail.entity";

/** Reads the latest killmails of one solar system from an external source (zKillboard). */
export interface SystemKillSource {
  /** Newest first, at most `SYSTEM_KILLS_MAX`. */
  fetchSystemKills(systemId: SystemId): Promise<readonly Killmail[]>;
}

export const SYSTEM_KILL_SOURCE_TOKEN = createToken<SystemKillSource>("activity.SystemKillSource");
