import { createToken } from "../../di/token";

/** What Threat needs to know about ships, without coupling `threat/` to `activity/`. */
export interface GangShipSource {
  /** Never rejects: a ship type it cannot look up is left out of the map. */
  resolveShipGroups(shipTypeIds: readonly number[]): Promise<ReadonlyMap<number, number>>;
  /** The tactical role of a ship group. */
  roleOfShipGroup(groupId: number): string;
}

export const GANG_SHIP_SOURCE_TOKEN = createToken<GangShipSource>("threat.GangShipSource");
