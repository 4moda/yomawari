import type { SystemId } from "../../shared-kernel/system-id.value";
import type { JumpGraph, NeighborOptions } from "./jump-graph.service";

/** The number of jumps (stargates and Ansiblex) between two systems. */
export type JumpDistance = number;

export interface NearbySystem {
  readonly systemId: SystemId;
  readonly distance: JumpDistance;
}

/** Finds the systems within N jumps of one or more start systems (one system, or a route). */
export class NeighborhoodFinder {
  constructor(private readonly graph: JumpGraph) {}

  /**
   * Every system within `maxJumps` of the nearest start, the starts included (distance 0), each
   * with its fewest jumps. Sorted by distance, then by id. Throws UnknownSystemError for an
   * unknown start, and RangeError for no starts or a `maxJumps` that is not a whole number >= 0.
   */
  within(
    starts: readonly SystemId[],
    maxJumps: number,
    options: NeighborOptions = {},
  ): readonly NearbySystem[] {
    if (starts.length === 0) {
      throw new RangeError("At least one start system is needed");
    }
    if (!Number.isSafeInteger(maxJumps) || maxJumps < 0) {
      throw new RangeError(`maxJumps must be a whole number of 0 or more, got ${String(maxJumps)}`);
    }
    for (const start of starts) this.graph.system(start);

    // Breadth-first search from all starts at once: each ring is one jump further than the last.
    const distances = new Map<SystemId, JumpDistance>(starts.map((start) => [start, 0]));
    let ring: SystemId[] = [...distances.keys()];
    for (let distance = 1; distance <= maxJumps && ring.length > 0; distance++) {
      const next: SystemId[] = [];
      for (const id of ring) {
        for (const neighbor of this.graph.neighbors(id, options)) {
          if (distances.has(neighbor)) continue;
          distances.set(neighbor, distance);
          next.push(neighbor);
        }
      }
      ring = next;
    }

    return [...distances]
      .map(([systemId, distance]) => ({ systemId, distance }))
      .sort((a, b) => a.distance - b.distance || a.systemId - b.systemId);
  }
}
