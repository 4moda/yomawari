import { createKillmail, type KillmailInput } from "@yomawari/domain/activity/killmail.entity";
import { lastLossAt, mergePods } from "@yomawari/domain/activity/pod-merge.service";
import {
  SYSTEM_KILLS_MAX,
  type SystemKillDto,
  type VictimStandingDto,
} from "@yomawari/shared/activity";

export type PublishedKill = Omit<KillmailInput, "occurredAt" | "sequence"> & {
  readonly sequence: number;
  readonly occurredAt: string;
};

/** Assemble a system's file entries, preferring the most recently published copy of each id. */
export function assembleSystemKills(
  systemId: number,
  entries: readonly PublishedKill[],
  names: Readonly<Record<string, string>>,
  tickers: Readonly<Record<string, string>>,
  standing: (victim: KillmailInput["victim"]) => VictimStandingDto,
): SystemKillDto[] {
  const byId = new Map<number, PublishedKill>();
  for (const entry of entries) {
    if (entry.systemId !== systemId) continue;
    const previous = byId.get(entry.id);
    if (previous === undefined || entry.sequence > previous.sequence) byId.set(entry.id, entry);
  }
  const name = (id: number | null) => (id === null ? null : (names[String(id)] ?? null));
  return mergePods(
    [...byId.values()].map((entry) =>
      createKillmail({ ...entry, occurredAt: new Date(entry.occurredAt) }),
    ),
  )
    .sort((a, b) => lastLossAt(b).getTime() - lastLossAt(a).getTime())
    .slice(0, SYSTEM_KILLS_MAX)
    .map(({ id, occurredAt, victim, attackers, totalValue, pod }) => ({
      killmailId: id,
      occurredAt: occurredAt.toISOString(),
      victimShipTypeId: victim.shipTypeId,
      victimShipName: name(victim.shipTypeId),
      victimCharacterId: victim.characterId,
      victimName: name(victim.characterId),
      victimCorporationId: victim.corporationId,
      victimCorporationName: name(victim.corporationId),
      victimAllianceId: victim.allianceId,
      victimAllianceName: name(victim.allianceId),
      victimTicker: tickers[String(victim.allianceId ?? victim.corporationId ?? 0)] ?? null,
      victimStanding: standing(victim),
      attackerShipTypeId: attackers[0]?.shipTypeId ?? null,
      attackerShipName: name(attackers[0]?.shipTypeId ?? null),
      attackerCount: attackers.length,
      totalValue,
      pod: pod === null ? null : { ...pod, occurredAt: pod.occurredAt.toISOString() },
    }));
}
