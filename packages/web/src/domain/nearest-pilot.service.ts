/** A character and the system it is in. The map draws one marker for each. */
export interface Pilot {
  characterId: number;
  name: string;
  systemId: number;
}

/** A character of the viewer's, with the jumps from where it is (`jumpDistances`). */
export interface PilotDistances {
  readonly characterId: number;
  readonly name: string;
  readonly distances: ReadonlyMap<number, number>;
}

export interface NearPilot {
  readonly characterId: number;
  readonly name: string;
  readonly jumps: number;
}

/** For every system one of the pilots can reach: who is nearest (the first of equals). */
export function nearestPilots(pilots: readonly PilotDistances[]): Map<number, NearPilot> {
  const nearest = new Map<number, NearPilot>();
  for (const { characterId, name, distances } of pilots) {
    for (const [systemId, jumps] of distances) {
      const known = nearest.get(systemId);
      if (known === undefined || jumps < known.jumps) {
        nearest.set(systemId, { characterId, name, jumps });
      }
    }
  }
  return nearest;
}

/** Everyone at most `maxJumps` from the system, the nearest first. */
export function pilotsWithin(
  pilots: readonly PilotDistances[],
  systemId: number,
  maxJumps: number,
): NearPilot[] {
  return pilots
    .flatMap(({ characterId, name, distances }) => {
      const jumps = distances.get(systemId);
      return jumps === undefined || jumps > maxJumps ? [] : [{ characterId, name, jumps }];
    })
    .sort((a, b) => a.jumps - b.jumps);
}
