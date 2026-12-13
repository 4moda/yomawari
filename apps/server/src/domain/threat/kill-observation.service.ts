import type { CharacterId } from "../../shared-kernel/character-id.value";
import type { SystemId } from "../../shared-kernel/system-id.value";
import type { GangObservation } from "./gang-detector.service";
import { GANG_CAPABILITIES, type Capability } from "./gang.entity";

/** What a gang observation takes from a kill. An attacker without a character is an NPC. */
export interface GangKill {
  readonly systemId: SystemId;
  readonly occurredAt: Date;
  readonly attackers: readonly {
    readonly characterId: CharacterId | null;
    readonly shipTypeId: number | null;
  }[];
}

/** The ship types flown by players in the kills, each once. */
export function playerShipTypeIds(kills: readonly GangKill[]): number[] {
  return [
    ...new Set(
      kills.flatMap((kill) =>
        kill.attackers.flatMap(({ characterId, shipTypeId }) =>
          characterId !== null && shipTypeId !== null ? [shipTypeId] : [],
        ),
      ),
    ),
  ];
}

/**
 * The player attackers of a kill, seen together, with the high-threat capabilities among their
 * ships' roles. `roleOf` answers `undefined` for a ship type it does not know.
 */
export function observationOfKill(
  kill: GangKill,
  roleOf: (shipTypeId: number) => string | undefined,
): GangObservation {
  const memberIds: CharacterId[] = [];
  const capabilities: Capability[] = [];
  for (const { characterId, shipTypeId } of kill.attackers) {
    if (characterId === null) continue;
    memberIds.push(characterId);
    const role = shipTypeId === null ? undefined : roleOf(shipTypeId);
    if (isCapability(role)) capabilities.push(role);
  }
  return {
    systemId: kill.systemId,
    observedAt: kill.occurredAt,
    source: "killmail",
    memberIds,
    capabilities,
  };
}

function isCapability(role: string | undefined): role is Capability {
  return (GANG_CAPABILITIES as readonly (string | undefined)[]).includes(role);
}
