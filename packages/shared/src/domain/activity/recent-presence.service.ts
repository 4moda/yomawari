import type { SystemId } from "../shared-kernel/system-id.value";
import { isCapsule, type Killmail, type KillmailParticipant } from "./killmail.entity";
import { mergePods } from "./pod-merge.service";

/** A player where last seen, with the ship seen there (null: unknown). */
export interface SeenPlayer {
  readonly characterId: number;
  readonly corporationId: number | null;
  readonly allianceId: number | null;
  readonly shipTypeId: number | null;
  /** The kill of the latest appearance, and when it happened. */
  readonly killmailId: number;
  readonly seenAt: Date;
}

/** What recent killmails say about one system. */
export interface SystemPresence {
  readonly systemId: SystemId;
  /** The newest kill here. It and the count leave out what only NPCs did. */
  readonly kill: Killmail;
  readonly killCount: number;
  readonly newestKillAt: Date;
  /** Players last seen attacking here, newest first. */
  readonly attackers: readonly SeenPlayer[];
  /** Players last seen losing a ship here, newest first. */
  readonly losses: readonly SeenPlayer[];
  readonly latestLossAt: Date | null;
}

interface Appearance {
  readonly who: KillmailParticipant;
  readonly kill: Killmail;
  readonly attacked: boolean;
}

interface Seen {
  player: SeenPlayer;
  readonly systemId: SystemId;
  readonly attacked: boolean;
  /** The kill of their latest appearance; `player.killmailId` can name the ship before a pod. */
  readonly latestKillId: number;
}

/**
 * Where each player was last seen (RecentPresence in docs/domain/contexts.md). A player counts in
 * one system only, the one of their latest appearance by kill time, and as what they were then:
 * an attacker or a loss. At the same time, an attack counts. A loss of a capsule shows the ship
 * lost before it in that system, when the window holds it. Systems where no player was last seen
 * are left out; the system with the newest kill comes first. NPCs are not players, and a loss to
 * NPCs alone only takes the player away from where they were: it is not shown.
 */
export function recentPresence(kills: readonly Killmail[]): SystemPresence[] {
  const newestFirst = [...kills].sort(
    (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime() || b.id - a.id,
  );
  const byPlayers = killsByPlayers(kills);
  const appearances = newestFirst
    .flatMap((kill): Appearance[] => [
      ...kill.attackers.map((who) => ({ who, kill, attacked: true })),
      { who: kill.victim, kill, attacked: false },
    ])
    // Stable: only attacks move ahead of losses of the same time.
    .sort(
      (a, b) =>
        b.kill.occurredAt.getTime() - a.kill.occurredAt.getTime() ||
        Number(b.attacked) - Number(a.attacked),
    );

  const seen = new Map<number, Seen>();
  /** Players whose loss so far is only a capsule. */
  const podOnly = new Set<number>();
  for (const { who, kill, attacked } of appearances) {
    const { characterId, corporationId, allianceId, shipTypeId } = who;
    if (characterId === null) continue;
    const last = seen.get(characterId);
    if (last === undefined) {
      seen.set(characterId, {
        player: {
          characterId,
          corporationId,
          allianceId,
          shipTypeId,
          killmailId: kill.id,
          seenAt: kill.occurredAt,
        },
        systemId: kill.systemId,
        attacked,
        latestKillId: kill.id,
      });
      if (!attacked && isCapsule(who)) podOnly.add(characterId);
    } else if (
      !attacked &&
      podOnly.has(characterId) &&
      last.systemId === kill.systemId &&
      !isCapsule(who)
    ) {
      // The newest ship lost before the capsule; the time stays that of the capsule.
      last.player = { ...last.player, shipTypeId, killmailId: kill.id };
      podOnly.delete(characterId);
    } else if (
      // An older attack in the same system fills in a ship the newest one did not tell.
      last.player.shipTypeId === null &&
      last.attacked &&
      attacked &&
      last.systemId === kill.systemId
    ) {
      last.player = { ...last.player, shipTypeId };
    }
  }

  const bySystem = new Map<SystemId, Killmail[]>();
  for (const kill of newestFirst.filter(({ id }) => byPlayers.has(id))) {
    const group = bySystem.get(kill.systemId);
    if (group === undefined) bySystem.set(kill.systemId, [kill]);
    else group.push(kill);
  }
  const all = [...seen.values()].filter(({ latestKillId }) => byPlayers.has(latestKillId));
  return [...bySystem].flatMap(([systemId, group]) => {
    const here = all.filter((entry) => entry.systemId === systemId);
    const [newest] = group;
    if (here.length === 0 || newest === undefined) return [];
    const losses = here.filter((entry) => !entry.attacked);
    return [
      {
        systemId,
        kill: newest,
        killCount: group.length,
        newestKillAt: newest.occurredAt,
        attackers: here.filter((entry) => entry.attacked).map((entry) => entry.player),
        losses: losses.map((entry) => entry.player),
        latestLossAt: losses[0]?.player.seenAt ?? null,
      },
    ];
  });
}

/** The ids of the kills that a player took part in. A ship and its pod count as one kill. */
function killsByPlayers(kills: readonly Killmail[]): ReadonlySet<number> {
  return new Set(
    mergePods(kills)
      .filter(({ attackers }) => attackers.some(({ characterId }) => characterId !== null))
      .flatMap(({ id, pod }) => (pod === null ? [id] : [id, pod.killmailId])),
  );
}
