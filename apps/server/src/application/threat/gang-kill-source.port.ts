import { createToken } from "../../di/token";
import type { SystemId } from "../../shared-kernel/system-id.value";
import type { GangObservation } from "../../domain/threat/gang-detector.service";

/**
 * Provides recent killmail observations to Threat without coupling `threat/` to `activity/`.
 * Bridged in `composition/core.registry.ts`.
 */
export interface GangKillSource {
  fetchKillObservations(since: Date): Promise<readonly GangObservation[]>;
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
