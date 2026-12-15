import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { GangKill } from "@yomawari/domain/threat/kill-observation.service";

/**
 * Provides recent kills to Threat without coupling `threat/` to `activity/`.
 * Bridged in `composition/core.registry.ts`.
 */
export interface GangKillSource {
  /** Rejects while there is no data: that is not the same as no kills. */
  fetchKills(since: Date): Promise<readonly GangKill[]>;
}

export const GANG_KILL_SOURCE_TOKEN = createToken<GangKillSource>("threat.GangKillSource");

/**
 * Looks up solar system display names without coupling `threat/` to `cartography/`.
 * Bridged in `composition/core.registry.ts`.
 */
export interface SystemNameLookup {
  findSystemName(systemId: SystemId): string | null;
}

export const THREAT_SYSTEM_NAME_LOOKUP_TOKEN =
  createToken<SystemNameLookup>("threat.SystemNameLookup");
