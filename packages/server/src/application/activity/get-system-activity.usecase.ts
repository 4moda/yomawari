import { ACTIVITY_FORMAT_VERSION, type ActivityFile } from "@yomawari/shared/activity";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import { ACTIVITY_SOURCE_TOKEN, type ActivitySource } from "./activity-source.port";

/** The last hour's jumps and kills, for the systems where something happened. */
@injectable()
export class GetSystemActivityUseCase {
  constructor(@inject(ACTIVITY_SOURCE_TOKEN) private readonly activitySource: ActivitySource) {}

  /** Sorted by system id, so equal answers give equal files. */
  async execute(): Promise<ActivityFile> {
    const all = await this.activitySource.fetchSystemActivity();
    return {
      formatVersion: ACTIVITY_FORMAT_VERSION,
      systemActivities: all
        .filter(
          ({ shipJumps, shipKills, podKills, npcKills }) =>
            shipJumps + shipKills + podKills + npcKills > 0,
        )
        .sort((a, b) => a.systemId - b.systemId),
    };
  }
}

export const GET_SYSTEM_ACTIVITY_USECASE_TOKEN = createToken<GetSystemActivityUseCase>(
  "activity.GetSystemActivityUseCase",
);
