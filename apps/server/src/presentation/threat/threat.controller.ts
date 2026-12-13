import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { GangsResponse } from "@yomawari/shared/threat";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  GET_ACTIVE_GANGS_USECASE_TOKEN,
  type GetActiveGangsUseCase,
} from "../../application/threat/get-active-gangs.usecase";
import type { GangViewer } from "../../application/threat/gang-friend-source.port";

/** Threat endpoints. Knows nothing about HTTP or external API shapes. */
@injectable()
export class ThreatController {
  constructor(
    @inject(GET_ACTIVE_GANGS_USECASE_TOKEN)
    private readonly getActiveGangs: GetActiveGangsUseCase,
  ) {}

  /** `viewer` alone decides whose intel is used; null uses killmails only. */
  async gangs(viewer: GangViewer | null): Promise<GangsResponse | ApiErrorResponse> {
    let result;
    try {
      result = await this.getActiveGangs.execute(viewer);
    } catch (error) {
      console.warn(
        `Could not detect gangs: ${error instanceof Error ? error.message : String(error)}`,
      );
      return apiError("unavailable", "Killmail data is not available right now");
    }
    return {
      gangs: result.gangs.map((gang) => ({
        id: gang.id,
        memberCount: gang.memberCount,
        memberIds: [...gang.members],
        lastSystemId: gang.lastSystemId,
        lastSystemName: gang.lastSystemName,
        lastSeenAt: gang.lastSeenAt.toISOString(),
        lastSource: gang.lastSource,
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
