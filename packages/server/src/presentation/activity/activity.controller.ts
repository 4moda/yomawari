import type { ActivityFile } from "@yomawari/shared/activity";
import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  type GetSystemActivityUseCase,
} from "../../application/activity/get-system-activity.usecase";

/** data/activity.json of the local server. In the cloud, a scheduled Lambda writes the file. */
@injectable()
export class ActivityController {
  constructor(
    @inject(GET_SYSTEM_ACTIVITY_USECASE_TOKEN)
    private readonly getSystemActivity: GetSystemActivityUseCase,
  ) {}

  async file(): Promise<ActivityFile | ApiErrorResponse> {
    try {
      return await this.getSystemActivity.execute();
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
