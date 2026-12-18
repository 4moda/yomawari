interface BridgePair {
  readonly from: number;
  readonly to: number;
}

interface VisiblePilot {
  readonly characterId: number;
  readonly characterName: string | null;
  readonly ansiblex?: {
    readonly lastVerifiedSyncAtMs: number;
    readonly bridges: readonly BridgePair[];
  };
}
export type BridgeObservation = {
  readonly characterId: number;
  readonly characterName: string | null;
  readonly status: "detected" | "notDetected" | "unknown";
  readonly atMs?: number;
};
export interface RosterBridgeWarning {
  readonly from: number;
  readonly to: number;
  readonly observations: readonly BridgeObservation[];
}

function keyOf({ from, to }: BridgePair): string {
  return `${String(from)}:${String(to)}`;
}

/** Compare only the currently displayed online-and-located roster response. No route input. */
export function rosterAnsiblex(markers: readonly VisiblePilot[]) {
  const union = new Map<string, readonly [number, number]>();
  const reviewed = markers.map(({ characterId, characterName, ansiblex }) => {
    const pairs = new Set<string>();
    for (const bridge of ansiblex?.bridges ?? []) {
      const key = keyOf(bridge);
      pairs.add(key);
      if (!union.has(key)) union.set(key, [bridge.from, bridge.to]);
    }
    return { characterId, characterName, atMs: ansiblex?.lastVerifiedSyncAtMs, pairs };
  });
  const warnings: RosterBridgeWarning[] = [];
  for (const [key, [from, to]] of union) {
    if (!reviewed.some(({ atMs, pairs }) => atMs !== undefined && !pairs.has(key))) continue;
    warnings.push({
      from,
      to,
      observations: reviewed.map(({ characterId, characterName, atMs, pairs }) => ({
        characterId,
        characterName,
        ...(atMs === undefined
          ? { status: "unknown" }
          : { status: pairs.has(key) ? "detected" : "notDetected", atMs }),
      })),
    });
  }
  return { bridges: [...union.values()], warnings };
}
