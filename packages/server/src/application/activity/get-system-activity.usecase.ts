import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemActivity } from "@yomawari/shared/domain/activity/system-activity.value";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import { ACTIVITY_SOURCE_TOKEN, type ActivitySource } from "./activity-source.port";

/**
 * Output of `GetSystemActivityUseCase`: only systems with at least one non-zero count, sorted by
 * `systemId` ascending.
 */
export interface SystemActivityResult {
  readonly systemActivities: readonly SystemActivity[];
}

interface MutableActivityCounts {
  shipJumps: number;
  shipKills: number;
  podKills: number;
  npcKills: number;
  observedAt: Date;
}

/**
 * Aggregates 1-hour ESI system jump/kill statistics per solar system.
 */
@injectable()
export class GetSystemActivityUseCase {
  constructor(@inject(ACTIVITY_SOURCE_TOKEN) private readonly activitySource: ActivitySource) {}

  async execute(): Promise<SystemActivityResult> {
    const esiActivity = await this.activitySource.fetchSystemActivity();

    const bySystem = new Map<SystemId, MutableActivityCounts>();
    for (const entry of esiActivity) {
      const existing = bySystem.get(entry.systemId);
      if (existing === undefined) {
        bySystem.set(entry.systemId, {
          shipJumps: entry.shipJumps,
          shipKills: entry.shipKills,
          podKills: entry.podKills,
          npcKills: entry.npcKills,
          observedAt: entry.observedAt,
        });
      } else {
        existing.shipJumps += entry.shipJumps;
        existing.shipKills += entry.shipKills;
        existing.podKills += entry.podKills;
        existing.npcKills += entry.npcKills;
        if (entry.observedAt.getTime() > existing.observedAt.getTime()) {
          existing.observedAt = entry.observedAt;
        }
      }
    }

    const systemActivities: SystemActivity[] = [];
    for (const [systemId, counts] of bySystem) {
      if (
        counts.shipJumps === 0 &&
        counts.shipKills === 0 &&
        counts.podKills === 0 &&
        counts.npcKills === 0
      ) {
        continue;
      }
      systemActivities.push({ systemId, ...counts });
    }
    systemActivities.sort((a, b) => a.systemId - b.systemId);

    return { systemActivities };
  }
}

export const GET_SYSTEM_ACTIVITY_USECASE_TOKEN = createToken<GetSystemActivityUseCase>(
  "activity.GetSystemActivityUseCase",
);
