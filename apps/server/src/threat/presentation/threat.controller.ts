import type { GangsResponse } from "@yomawari/shared/threat";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  GET_ACTIVE_GANGS_USECASE_TOKEN,
  type GetActiveGangsUseCase,
} from "../application/get-active-gangs.usecase";

/** Threat endpoints. Knows nothing about HTTP or external API shapes. */
@injectable()
export class ThreatController {
  constructor(
    @inject(GET_ACTIVE_GANGS_USECASE_TOKEN)
    private readonly getActiveGangs: GetActiveGangsUseCase,
  ) {}

  async gangs(): Promise<GangsResponse> {
    const result = await this.getActiveGangs.execute();
    return {
      gangs: result.gangs.map((gang) => ({
        id: gang.id,
        memberCount: gang.memberCount,
        memberIds: [...gang.members],
        lastSystemId: gang.lastSystemId,
        lastSystemName: gang.lastSystemName,
        lastSeenAt: gang.lastSeenAt.toISOString(),
        capabilities: [...gang.capabilities],
        confidence: gang.confidence,
        sightings: gang.sightings.map((sighting) => ({
          systemId: sighting.systemId,
          systemName: sighting.systemName,
          observedAt: sighting.observedAt.toISOString(),
          source: sighting.source,
        })),
      })),
      observedAt: result.observedAt.toISOString(),
    };
  }
}

export const THREAT_CONTROLLER_TOKEN = createToken<ThreatController>("threat.ThreatController");
