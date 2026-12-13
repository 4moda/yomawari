import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "../../shared-kernel/character-id.value";
import type { SystemId } from "../../shared-kernel/system-id.value";
import { detectGangs } from "../../domain/threat/gang-detector.service";
import { DEFAULT_GANG_POLICY, type GangPolicy } from "../../domain/threat/gang-policy.value";
import {
  gangConfidence,
  type Capability,
  type GangId,
  type SightingSource,
} from "../../domain/threat/gang.entity";
import { observationOfKill, playerShipTypeIds } from "../../domain/threat/kill-observation.service";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
  type GangKillSource,
  type SystemNameLookup,
} from "./gang-kill-source.port";
import { GANG_SHIP_SOURCE_TOKEN, type GangShipSource } from "./gang-ship-source.port";

/** One sighting enriched with its solar system name. */
export interface ActiveGangSighting {
  readonly systemId: SystemId;
  readonly systemName: string | null;
  readonly observedAt: Date;
  readonly source: SightingSource;
}

/** Active gang enriched with system names and current confidence score. */
export interface ActiveGang {
  readonly id: GangId;
  readonly members: readonly CharacterId[];
  readonly memberCount: number;
  readonly lastSystemId: SystemId;
  readonly lastSystemName: string | null;
  readonly lastSeenAt: Date;
  readonly capabilities: readonly Capability[];
  readonly confidence: number;
  readonly sightings: readonly ActiveGangSighting[];
}

/** Output of `GetActiveGangsUseCase`. */
export interface ActiveGangsResult {
  readonly gangs: readonly ActiveGang[];
  readonly observedAt: Date;
}

/**
 * Fetches recent kills within `policy.memoryWindowMs`, runs `detectGangs` on what they show
 * (`observationOfKill`), and enriches each active gang with solar system names and confidence.
 * Rejects when the kill source fails, so that missing data does not look like "no gangs".
 */
@injectable()
export class GetActiveGangsUseCase {
  constructor(
    @inject(GANG_KILL_SOURCE_TOKEN) private readonly killSource: GangKillSource,
    @inject(GANG_SHIP_SOURCE_TOKEN) private readonly shipSource: GangShipSource,
    @inject(THREAT_SYSTEM_NAME_LOOKUP_TOKEN) private readonly systemNameLookup: SystemNameLookup,
    private readonly policy: GangPolicy = DEFAULT_GANG_POLICY,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<ActiveGangsResult> {
    const observedAt = new Date(this.now().getTime());
    const since = new Date(observedAt.getTime() - this.policy.memoryWindowMs);

    const kills = await this.killSource.fetchKills(since);
    // Killmails carry only the ship type, and the role follows from its group.
    const groups = await this.shipSource.resolveShipGroups(playerShipTypeIds(kills));
    const roleOf = (shipTypeId: number): string | undefined => {
      const groupId = groups.get(shipTypeId);
      return groupId === undefined ? undefined : this.shipSource.roleOfShipGroup(groupId);
    };
    const observations = kills.map((kill) => observationOfKill(kill, roleOf));
    const { gangs } = detectGangs(observations, observedAt, this.policy);

    return {
      gangs: gangs.map((gang) => ({
        id: gang.id,
        members: gang.members,
        memberCount: gang.members.length,
        lastSystemId: gang.lastSeen.systemId,
        lastSystemName: this.systemNameLookup.findSystemName(gang.lastSeen.systemId),
        lastSeenAt: gang.lastSeen.observedAt,
        capabilities: gang.capabilities,
        confidence: gangConfidence(gang.lastSeen.observedAt, observedAt, this.policy),
        sightings: gang.sightings.map((sighting) => ({
          systemId: sighting.systemId,
          systemName: this.systemNameLookup.findSystemName(sighting.systemId),
          observedAt: sighting.observedAt,
          source: sighting.source,
        })),
      })),
      observedAt,
    };
  }
}

export const GET_ACTIVE_GANGS_USECASE_TOKEN = createToken<GetActiveGangsUseCase>(
  "threat.GetActiveGangsUseCase",
);
