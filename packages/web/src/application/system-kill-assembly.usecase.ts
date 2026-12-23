import {
  createKillmail,
  type KillmailInput,
} from "@yomawari/shared/domain/activity/killmail.entity";
import { lastLossAt, mergePods } from "@yomawari/shared/domain/activity/pod-merge.service";
import {
  buildShipGroupLookup,
  classifyRecentKills,
  DEFAULT_RECENT_KILLS_LIMITS,
  materializeRecentKills,
  selectedRecord,
  type RecentKillsViewer,
} from "@yomawari/shared/domain/activity/recent-kills.service";
import {
  SYSTEM_KILL_ATTACKERS_MAX,
  SYSTEM_KILLS_MAX,
  type SystemKillDto,
} from "@yomawari/shared/activity";

export type PublishedKill = Omit<KillmailInput, "occurredAt" | "sequence"> & {
  readonly sequence: number;
  readonly cursor?: number | undefined;
  readonly publishedAt?: string | undefined;
  readonly occurredAt: string;
};

/** Compare copies from latest/history, including untagged v1 rows left by an older server. */
export function newerPublishedKill(entry: PublishedKill, previous: PublishedKill): boolean {
  if (entry.cursor !== undefined && previous.cursor !== undefined)
    return entry.cursor > previous.cursor;
  if (entry.publishedAt !== undefined && previous.publishedAt !== undefined) {
    const difference = Date.parse(entry.publishedAt) - Date.parse(previous.publishedAt);
    if (difference !== 0) return difference > 0;
  }
  return entry.sequence > previous.sequence;
}

/**
 * Assemble a system's file entries, preferring the most recently published copy of each id. Unlike
 * the reports' records, kills without any player are in it.
 */
export function assembleSystemKills(
  systemId: number,
  entries: readonly PublishedKill[],
  names: Readonly<Record<string, string>>,
  tickers: Readonly<Record<string, string>>,
  viewer: RecentKillsViewer,
): SystemKillDto[] {
  const byId = new Map<number, PublishedKill>();
  for (const entry of entries) {
    if (entry.systemId !== systemId) continue;
    const previous = byId.get(entry.id);
    if (previous === undefined || newerPublishedKill(entry, previous)) byId.set(entry.id, entry);
  }
  const kills = mergePods(
    [...byId.values()].map((entry) =>
      createKillmail({ ...entry, occurredAt: new Date(entry.occurredAt) }),
    ),
  )
    .sort((a, b) => lastLossAt(b).getTime() - lastLossAt(a).getTime())
    .slice(0, SYSTEM_KILLS_MAX);
  const classified = classifyRecentKills(
    {
      systems: [],
      records: kills.map(selectedRecord),
      truncated: false,
      recordsTruncated: false,
    },
    viewer,
    { ...DEFAULT_RECENT_KILLS_LIMITS, maxAttackers: SYSTEM_KILL_ATTACKERS_MAX },
  );
  const { records } = materializeRecentKills(classified, viewer, {
    nameOf: (id) => (id === null ? null : (names[String(id)] ?? null)),
    tickerOf: (who) => tickers[String(who.allianceId ?? who.corporationId ?? 0)] ?? null,
    shipGroupOf: buildShipGroupLookup(kills),
  });
  const valueOf = new Map(kills.map(({ id, totalValue }) => [id, totalValue]));
  return records.map(({ attackers, pod, occurredAt, ...record }) => ({
    ...record,
    occurredAt: occurredAt.toISOString(),
    pod: pod && { ...pod, occurredAt: pod.occurredAt.toISOString() },
    attackers: {
      playerCount: attackers.playerCount,
      friendlyCount: attackers.friendlyCount,
      ships: attackers.ships,
      pilots: attackers.pilots,
    },
    totalValue: valueOf.get(record.killmailId) ?? 0,
  }));
}
