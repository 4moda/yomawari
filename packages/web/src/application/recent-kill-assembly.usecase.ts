import { createKillmail } from "@yomawari/shared/domain/activity/killmail.entity";
import { POD_WINDOW_MS, type PodLoss } from "@yomawari/shared/domain/activity/pod-merge.service";
import {
  assembleRecentKills,
  type PlayerTally,
  type RecentKillsLimits,
  type RecentKillsViewer,
} from "@yomawari/shared/domain/activity/recent-kills.service";
import {
  RECENT_KILL_ATTACKERS_MAX,
  RECENT_KILL_PILOTS_MAX,
  RECENT_KILL_RECORDS_PER_SYSTEM,
  RECENT_KILLS_MAX,
  type PodLossDto,
  type RecentKillDto,
  type RecentPlayersDto,
} from "@yomawari/shared/activity";
import type { BrowserKillRecord } from "./activity-api.port";
import { newerPublishedKill, type PublishedKill } from "./system-kill-assembly.usecase";

const LIMITS: RecentKillsLimits = {
  maxSystems: RECENT_KILLS_MAX,
  maxPilots: RECENT_KILL_PILOTS_MAX,
  maxRecordsPerSystem: RECENT_KILL_RECORDS_PER_SYSTEM,
  maxAttackers: RECENT_KILL_ATTACKERS_MAX,
};

export interface AssembledRecentKillsDto {
  readonly kills: readonly RecentKillDto[];
  readonly records: readonly BrowserKillRecord[];
  readonly truncated: boolean;
  readonly recordsTruncated: boolean;
}

/**
 * Assembles map reports and kill records from `latest.json` entries, preferring the most recent
 * publication for duplicate killmail IDs and including ships up to `POD_WINDOW_MS` before `cutoff`
 * so pods inside the window merge with their ship.
 */
export function assembleRecentKillsDto(
  entries: readonly PublishedKill[],
  names: Readonly<Record<string, string>>,
  tickers: Readonly<Record<string, string>>,
  cutoff: Date,
  viewer: RecentKillsViewer,
  limits: RecentKillsLimits = LIMITS,
): AssembledRecentKillsDto {
  const earliestMs = cutoff.getTime() - POD_WINDOW_MS;
  const byId = new Map<number, PublishedKill>();
  for (const entry of entries) {
    if (Date.parse(entry.occurredAt) < earliestMs) continue;
    const previous = byId.get(entry.id);
    if (previous === undefined || newerPublishedKill(entry, previous)) byId.set(entry.id, entry);
  }
  const kills = [...byId.values()].map((entry) =>
    createKillmail({ ...entry, occurredAt: new Date(entry.occurredAt) }),
  );
  const assembled = assembleRecentKills({
    kills,
    cutoff,
    viewer,
    lookup: {
      nameOf: (id) => (id === null ? null : (names[String(id)] ?? null)),
      tickerOf: (who) => tickers[String(who.allianceId ?? who.corporationId ?? 0)] ?? null,
    },
    limits,
  });

  return {
    kills: assembled.kills.map(({ attackers, losses, ...kill }) => ({
      ...kill,
      occurredAt: kill.occurredAt.toISOString(),
      newestKillAt: kill.newestKillAt.toISOString(),
      attackers: toPlayers(attackers),
      losses: { ...toPlayers(losses), latestAt: losses.latestAt?.toISOString() ?? null },
    })),
    records: assembled.records.map(({ attackers: { playerIds, ...attackers }, ...record }) => ({
      ...record,
      occurredAt: record.occurredAt.toISOString(),
      pod: toPod(record.pod),
      attackers,
      // The capped display pilots keep their original ordering. Delimit numeric IDs so
      // multiple-digit identifiers cannot collide, and keep multiplicity as in the tally.
      attackerIdentity: [...playerIds].sort((a, b) => a - b).join(","),
    })),
    truncated: assembled.truncated,
    recordsTruncated: assembled.recordsTruncated,
  };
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
