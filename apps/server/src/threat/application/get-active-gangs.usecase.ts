import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "../../shared-kernel/character-id.value";
import type { SystemId } from "../../shared-kernel/system-id.value";
import { detectGangs, type GangObservation } from "../domain/gang-detector.service";
import { DEFAULT_GANG_POLICY, type GangPolicy } from "../domain/gang-policy.value";
import {
  gangConfidence,
  type Capability,
  type GangId,
  type SightingSource,
} from "../domain/gang.entity";
import {
  GANG_KILL_SOURCE_TOKEN,
  THREAT_SYSTEM_NAME_LOOKUP_TOKEN,
  type GangKillSource,
  type SystemNameLookup,
} from "./gang-kill-source.port";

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
 * Fetches recent kill observations within `policy.memoryWindowMs`, runs `detectGangs`, and
 * enriches each active gang with solar system names and confidence. Gracefully returns an empty
 * gang list when the kill observation source fails.
 */
@injectable()
export class GetActiveGangsUseCase {
  constructor(
    @inject(GANG_KILL_SOURCE_TOKEN) private readonly killSource: GangKillSource,
    @inject(THREAT_SYSTEM_NAME_LOOKUP_TOKEN) private readonly systemNameLookup: SystemNameLookup,
    private readonly policy: GangPolicy = DEFAULT_GANG_POLICY,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<ActiveGangsResult> {
    const observedAt = new Date(this.now().getTime());
    const since = new Date(observedAt.getTime() - this.policy.memoryWindowMs);

    const observations = await this.loadObservations(since);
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

  private async loadObservations(since: Date): Promise<readonly GangObservation[]> {
    try {
      return await this.killSource.fetchKillObservations(since);
    } catch (error) {
      console.warn(`Could not load kill observations for gang detection: ${messageOf(error)}`);
      return [];
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const GET_ACTIVE_GANGS_USECASE_TOKEN = createToken<GetActiveGangsUseCase>(
  "threat.GetActiveGangsUseCase",
);
