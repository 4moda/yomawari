import type { SystemId } from "../../shared-kernel/system-id.value";
import type { GangObservation } from "./gang-detector.service";
import { isCapability, type GangPlayer, type IsFriend } from "./kill-observation.service";

/** What a gang observation takes from an intel report that is not a "clr". */
export interface GangIntel {
  readonly systemId: SystemId;
  readonly observedAt: Date;
  /** The characters named, each once. */
  readonly pilots: readonly GangPlayer[];
  /** One entry per ship written. */
  readonly shipTypeIds: readonly number[];
  /** The number written as "+N"; those people have no name and are never members. */
  readonly count: number | null;
}

/**
 * The named pilots of a report, seen together. A pilot who is a friend, or whose corporation is
 * not known (so it cannot be told), is left out. A ship is somebody's only when the report names
 * one pilot and one ship and no "+N"; otherwise it adds no capability.
 */
export function observationOfIntel(
  intel: GangIntel,
  roleOf: (shipTypeId: number) => string | undefined,
  isFriend: IsFriend,
): GangObservation {
  const memberIds = intel.pilots
    .filter((pilot) => pilot.corporationId !== null && !isFriend(pilot))
    .map(({ characterId }) => characterId);
  const [shipTypeId] = intel.shipTypeIds;
  const own =
    memberIds.length === 1 &&
    intel.pilots.length === 1 &&
    intel.shipTypeIds.length === 1 &&
    intel.count === null;
  const role = own && shipTypeId !== undefined ? roleOf(shipTypeId) : undefined;
  return {
    systemId: intel.systemId,
    observedAt: intel.observedAt,
    source: "intel",
    memberIds,
    capabilities: isCapability(role) ? [role] : [],
  };
}
