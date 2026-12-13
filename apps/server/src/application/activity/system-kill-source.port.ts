import { createToken } from "../../di/token";
import type { SystemId } from "../../shared-kernel/system-id.value";
import type { Killmail } from "../../domain/activity/killmail.entity";

/** What a system's kill list needs of a killmail: of the attackers, only how many. */
export type SystemKillmail = Pick<Killmail, "id" | "occurredAt" | "victim" | "totalValue"> & {
  readonly attackerCount: number;
};

/** Reads the latest killmails of one solar system from an external source (zKillboard). */
export interface SystemKillSource {
  /** Newest first, at most `SYSTEM_KILLS_MAX`. */
  fetchSystemKills(systemId: SystemId): Promise<readonly SystemKillmail[]>;
}

export const SYSTEM_KILL_SOURCE_TOKEN = createToken<SystemKillSource>("activity.SystemKillSource");
