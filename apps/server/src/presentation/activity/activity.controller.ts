import {
  ACTIVITY_SYSTEM_ID_PARAM,
  RECENT_KILL_MINUTES_PARAM,
  type PodLossDto,
  type RecentKillsResponse,
  type RecentPlayersDto,
  type SystemActivityResponse,
  type SystemKillsResponse,
} from "@yomawari/shared/activity";
import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import { REPORT_MINUTES_CHOICES, REPORT_MINUTES_DEFAULT } from "@yomawari/shared/settings";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { PodLoss } from "@yomawari/domain/activity/pod-merge.service";
import { toSystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { ViewerAuth } from "../../application/activity/friend-source.port";
import {
  GET_RECENT_KILLS_USECASE_TOKEN,
  type GetRecentKillsUseCase,
  type PlayerTally,
} from "../../application/activity/get-recent-kills.usecase";
import {
  GET_SYSTEM_ACTIVITY_USECASE_TOKEN,
  type GetSystemActivityUseCase,
} from "../../application/activity/get-system-activity.usecase";
import {
  GET_SYSTEM_KILLS_USECASE_TOKEN,
  type GetSystemKillsUseCase,
} from "../../application/activity/get-system-kills.usecase";
import {
  KNOWN_SYSTEM_SOURCE_TOKEN,
  type KnownSystemSource,
} from "../../application/activity/known-system-source.port";

/** Solar system ids: k-space, J-space and the special regions after it. */
const FIRST_SYSTEM_ID = 30_000_000;
const LAST_SYSTEM_ID = 32_999_999;

/** Activity endpoints. Knows nothing about HTTP or external API payloads. */
@injectable()
export class ActivityController {
  constructor(
    @inject(GET_SYSTEM_ACTIVITY_USECASE_TOKEN)
    private readonly getSystemActivity: GetSystemActivityUseCase,
    @inject(GET_SYSTEM_KILLS_USECASE_TOKEN)
    private readonly getSystemKills: GetSystemKillsUseCase,
    @inject(GET_RECENT_KILLS_USECASE_TOKEN)
    private readonly getRecentKills: GetRecentKillsUseCase,
    @inject(KNOWN_SYSTEM_SOURCE_TOKEN) private readonly knownSystems: KnownSystemSource,
  ) {}

  async systems(): Promise<SystemActivityResponse | ApiErrorResponse> {
    try {
      const result = await this.getSystemActivity.execute();
      return {
        systems: result.systems.map(
          ({ systemId, shipJumps, shipKills, podKills, npcKills, recentKills }) => ({
            systemId,
            shipJumps,
            shipKills,
            podKills,
            npcKills,
            recentKills,
          }),
        ),
        observedAt: result.observedAt.toISOString(),
        recentKillsSince: result.recentKillsSince?.toISOString() ?? null,
      };
    } catch (error) {
      console.warn(`Could not load system activity: ${messageOf(error)}`);
      return apiError("unavailable", "System activity data is temporarily unavailable");
    }
  }

  /** Where players were seen in the query's window; `viewer` tells their friends apart. */
  async recentKills(
    query: Readonly<Record<string, string>>,
    viewer: ViewerAuth | null,
  ): Promise<RecentKillsResponse | ApiErrorResponse> {
    const text = query[RECENT_KILL_MINUTES_PARAM] ?? String(REPORT_MINUTES_DEFAULT);
    const minutes = REPORT_MINUTES_CHOICES.find((choice) => String(choice) === text);
    if (minutes === undefined) {
      return apiError(
        "badRequest",
        `${RECENT_KILL_MINUTES_PARAM} must be one of: ${REPORT_MINUTES_CHOICES.join(", ")}`,
      );
    }
    // Said even while older kills are still here: they are no longer being refreshed.
    const blocked = this.getRecentKills.blockedUntil();
    if (blocked !== null) {
      return apiError("unavailable", "zKillboard has blocked the live feed", blocked.toISOString());
    }
    try {
      const { kills, records, recordsTruncated, since, truncated, personalized, observedAt } =
        await this.getRecentKills.execute(viewer, minutes);
      return {
        records: records.map((record) => ({
          ...record,
          occurredAt: record.occurredAt.toISOString(),
          pod: toPod(record.pod),
        })),
        recordsTruncated,
        kills: kills.map(({ attackers, losses, ...kill }) => ({
          ...kill,
          occurredAt: kill.occurredAt.toISOString(),
          newestKillAt: kill.newestKillAt.toISOString(),
          attackers: toPlayers(attackers),
          losses: { ...toPlayers(losses), latestAt: losses.latestAt?.toISOString() ?? null },
        })),
        since: since.toISOString(),
        truncated,
        personalized,
        observedAt: observedAt.toISOString(),
      };
    } catch (error) {
      console.warn(`Could not load recent kills: ${messageOf(error)}`);
      return apiError("unavailable", "Recent kills are temporarily unavailable");
    }
  }

  /** The latest killmails of the system in the query's `systemId`; `viewer` tells friends apart. */
  async kills(
    query: Readonly<Record<string, string>>,
    viewer: ViewerAuth | null,
  ): Promise<SystemKillsResponse | ApiErrorResponse> {
    const text = query[ACTIVITY_SYSTEM_ID_PARAM] ?? "";
    const systemId = /^\d+$/.test(text) ? Number(text) : 0;
    if (systemId < FIRST_SYSTEM_ID || systemId > LAST_SYSTEM_ID) {
      return apiError("badRequest", `${ACTIVITY_SYSTEM_ID_PARAM} must be a solar system id`);
    }
    // Only systems of the map are asked for and saved.
    if (!this.knownSystems.has(toSystemId(systemId))) {
      return apiError("notFound", `System ${String(systemId)} is not on the map`);
    }
    try {
      const { kills, missing, personalized, observedAt } = await this.getSystemKills.execute(
        toSystemId(systemId),
        viewer,
      );
      return {
        systemId,
        kills: kills.map((kill) => ({
          ...kill,
          occurredAt: kill.occurredAt.toISOString(),
          pod: toPod(kill.pod),
        })),
        missing,
        personalized,
        observedAt: observedAt.toISOString(),
      };
    } catch (error) {
      console.warn(`Could not load kills of system ${String(systemId)}: ${messageOf(error)}`);
      return apiError("unavailable", "Killmails are temporarily unavailable");
    }
  }
}

function toPod(pod: PodLoss | null): PodLossDto | null {
  return pod && { ...pod, occurredAt: pod.occurredAt.toISOString() };
}

function toPlayers({ playerCount, friendlyCount, ships, pilots }: PlayerTally): RecentPlayersDto {
  return {
    playerCount,
    friendlyCount,
    ships,
    pilots: pilots.map((pilot) => ({ ...pilot, lastSeenAt: pilot.lastSeenAt.toISOString() })),
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const ACTIVITY_CONTROLLER_TOKEN = createToken<ActivityController>(
  "activity.ActivityController",
);
