import { isCapsule, type Killmail, type KillmailParticipant } from "./killmail.entity";

/**
 * How soon after the ship a pod is the same loss (docs/domain/contexts.md). A pod is mostly caught
 * within seconds; bubbles and a chase make it minutes. Much later it is a fight of its own.
 */
export const POD_WINDOW_MS = 5 * 60 * 1000;

export interface PodLoss {
  readonly killmailId: number;
  readonly occurredAt: Date;
  readonly totalValue: number;
}

/** A killmail with the victim's pod, lost after it; null without one. */
export type KillWithPod = Killmail & { readonly pod: PodLoss | null };

/** A merged kill's time: that of its last loss, the pod's if there is one. */
export const lastLossAt = ({ occurredAt, pod }: KillWithPod): Date => pod?.occurredAt ?? occurredAt;

/** The same attacker on two killmails: a player by id, an NPC by owner and ship. */
const attackerKey = ({ characterId, corporationId, shipTypeId }: KillmailParticipant) =>
  characterId ?? `${String(corporationId)}:${String(shipTypeId)}`;

/**
 * Makes one of a ship and the pod its pilot then lost in the same system within `POD_WINDOW_MS`
 * (PodMerge in docs/domain/contexts.md). The ship's kill stays, with the pod beside it and the
 * attackers of both; the pod's kill goes. Without such a ship, or without a known pilot, a pod
 * stays a kill of its own. The order stays as given.
 */
export function mergePods(kills: readonly Killmail[]): KillWithPod[] {
  // At the same time, the ship comes first.
  const oldestFirst = [...kills].sort(
    (a, b) =>
      a.occurredAt.getTime() - b.occurredAt.getTime() ||
      Number(isCapsule(a.victim)) - Number(isCapsule(b.victim)),
  );
  /** Each pilot's latest ship that has no pod yet. */
  const ships = new Map<number, Killmail>();
  /** By the ship's killmail id. */
  const pods = new Map<number, Killmail>();
  for (const kill of oldestFirst) {
    const { characterId } = kill.victim;
    if (characterId === null) continue;
    if (!isCapsule(kill.victim)) {
      ships.set(characterId, kill);
      continue;
    }
    const ship = ships.get(characterId);
    if (
      ship?.systemId === kill.systemId &&
      kill.occurredAt.getTime() - ship.occurredAt.getTime() <= POD_WINDOW_MS
    ) {
      pods.set(ship.id, kill);
      ships.delete(characterId);
    }
  }

  const merged = new Set([...pods.values()].map(({ id }) => id));
  return kills
    .filter(({ id }) => !merged.has(id))
    .map((kill) => {
      const pod = pods.get(kill.id);
      if (pod === undefined) return { ...kill, pod: null };
      const known = new Set(kill.attackers.map(attackerKey));
      return {
        ...kill,
        attackers: [...kill.attackers, ...pod.attackers.filter((a) => !known.has(attackerKey(a)))],
        pod: { killmailId: pod.id, occurredAt: pod.occurredAt, totalValue: pod.totalValue },
      };
    });
}
