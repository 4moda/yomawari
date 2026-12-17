import type { SystemActivityResponse } from "@yomawari/shared/activity";
import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  type GetSystemActivityUseCase,
} from "../../application/activity/get-system-activity.usecase";

/** Activity endpoints. Knows nothing about HTTP or external API payloads. */
@injectable()
export class ActivityController {
  constructor(
    @inject(GET_SYSTEM_ACTIVITY_USECASE_TOKEN)
    private readonly getSystemActivity: GetSystemActivityUseCase,
  ) {}

  async systems(): Promise<SystemActivityResponse | ApiErrorResponse> {
    try {
      const result = await this.getSystemActivity.execute();
      return {
        systemActivities: result.systemActivities.map(
          ({ systemId, shipJumps, shipKills, podKills, npcKills, observedAt }) => ({
            systemId,
            shipJumps,
            shipKills,
            podKills,
            npcKills,
            observedAt: observedAt.toISOString(),
          }),
        ),
      };
    } catch (error) {
      console.warn(`Could not load system activity: ${messageOf(error)}`);
      return apiError("unavailable", "System activity data is temporarily unavailable");
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const ACTIVITY_CONTROLLER_TOKEN = createToken<ActivityController>(
  "activity.ActivityController",
);
