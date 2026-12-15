import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/domain/shared-kernel/system-id.value";
import type { Killmail } from "@yomawari/domain/activity/killmail.entity";
import { ACTIVITY_SOURCE_TOKEN, type ActivitySource } from "./activity-source.port";
import { KILLMAIL_SOURCE_TOKEN, type KillmailSource } from "./killmail-source.port";

/** Window of recent killmails combined with ESI 1-hour stats (1 hour). */
export const RECENT_KILLS_WINDOW_MS = 60 * 60 * 1000;

/** Combined 1-hour ESI activity and recent killmail count for one solar system. */
export interface MergedSystemActivity {
  readonly systemId: SystemId;
  readonly shipJumps: number;
  readonly shipKills: number;
  readonly podKills: number;
  readonly npcKills: number;
  readonly recentKills: number;
}

/**
 * Output of `GetSystemActivityUseCase`: only systems with at least one non-zero count, sorted by
 * `systemId` ascending.
 */
export interface SystemActivityResult {
  readonly systems: readonly MergedSystemActivity[];
  readonly observedAt: Date;
  /** `recentKills` counts from this time (later than an hour ago while history fills up);
   * null when there is no killmail data, so the zeros mean "unknown". */
  readonly recentKillsSince: Date | null;
}

interface MutableActivityCounts {
  shipJumps: number;
  shipKills: number;
  podKills: number;
  npcKills: number;
  recentKills: number;
}

/**
 * Combines 1-hour ESI system jump/kill statistics with recent killmails per solar system.
 * Falls back to zero `recentKills` when the killmail source fails so ESI stats remain available.
 */
@injectable()
export class GetSystemActivityUseCase {
  constructor(
    @inject(ACTIVITY_SOURCE_TOKEN) private readonly activitySource: ActivitySource,
    @inject(KILLMAIL_SOURCE_TOKEN) private readonly killmailSource: KillmailSource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(): Promise<SystemActivityResult> {
    const observedAt = new Date(this.now().getTime());
    const since = new Date(observedAt.getTime() - RECENT_KILLS_WINDOW_MS);

    const [esiActivity, recentKills] = await Promise.all([
      this.activitySource.fetchSystemActivity(),
      this.loadRecentKills(since),
    ]);

    const bySystem = new Map<SystemId, MutableActivityCounts>();
    const ensure = (systemId: SystemId): MutableActivityCounts => {
      let counts = bySystem.get(systemId);
      if (counts === undefined) {
        counts = { shipJumps: 0, shipKills: 0, podKills: 0, npcKills: 0, recentKills: 0 };
        bySystem.set(systemId, counts);
      }
      return counts;
    };

    for (const entry of esiActivity) {
      const counts = ensure(entry.systemId);
      counts.shipJumps += entry.shipJumps;
      counts.shipKills += entry.shipKills;
      counts.podKills += entry.podKills;
      counts.npcKills += entry.npcKills;
    }

    const sinceMs = since.getTime();
    for (const kill of recentKills ?? []) {
      if (kill.occurredAt.getTime() < sinceMs) continue;
      ensure(kill.systemId).recentKills += 1;
    }

    const systems: MergedSystemActivity[] = [];
    for (const [systemId, counts] of bySystem) {
      if (
        counts.shipJumps === 0 &&
        counts.shipKills === 0 &&
        counts.podKills === 0 &&
        counts.npcKills === 0 &&
        counts.recentKills === 0
      ) {
        continue;
      }
      systems.push({ systemId, ...counts });
    }
    systems.sort((a, b) => a.systemId - b.systemId);

    const historySince = recentKills === null ? null : this.killmailSource.historySince();
    const recentKillsSince =
      historySince === null ? null : new Date(Math.max(historySince.getTime(), sinceMs));

    return { systems, observedAt, recentKillsSince };
  }

  private async loadRecentKills(since: Date): Promise<readonly Killmail[] | null> {
    try {
      return await this.killmailSource.fetchRecentKills(since);
    } catch (error) {
      console.warn(`Could not load recent killmails: ${messageOf(error)}`);
      return null;
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const GET_SYSTEM_ACTIVITY_USECASE_TOKEN = createToken<GetSystemActivityUseCase>(
  "activity.GetSystemActivityUseCase",
);
