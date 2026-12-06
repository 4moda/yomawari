import type { SystemId } from "../../shared-kernel/system-id.value";
import type { Connection } from "./connection.value";
import { createSolarSystem, type SolarSystem } from "./solar-system.entity";

export class UnknownSystemError extends Error {
  override readonly name = "UnknownSystemError";

  constructor(readonly systemId: SystemId) {
    super(`System ${String(systemId)} is not on the map`);
  }
}

export class DuplicateSystemError extends Error {
  override readonly name = "DuplicateSystemError";

  constructor(readonly systemId: SystemId) {
    super(`System ${String(systemId)} is given more than once`);
  }
}

export interface NeighborOptions {
  /** Whether Ansiblex jump bridges count as jumps. Default: true. */
  readonly includeJumpBridges?: boolean;
}

type Adjacency = Map<SystemId, Set<SystemId>>;

/**
 * The map as a graph: systems joined by stargates and Ansiblex jump bridges. Immutable once built.
 * Every connection is two-way. A connection given twice (A-B and B-A, as the SDE lists each gate
 * from both sides) is kept once. A stargate and a bridge between the same pair are both kept, so
 * leaving out bridges still leaves the gate. A system without connections is allowed. The graph
 * keeps frozen copies of the systems.
 */
export class JumpGraph {
  private constructor(
    private readonly systems: ReadonlyMap<SystemId, SolarSystem>,
    private readonly stargates: Adjacency,
    private readonly jumpBridges: Adjacency,
  ) {
    Object.freeze(this);
  }

  /** Throws DuplicateSystemError for a repeated system, UnknownSystemError for an unknown end. */
  static build(systems: readonly SolarSystem[], connections: readonly Connection[]): JumpGraph {
    const byId = new Map<SystemId, SolarSystem>();
    for (const system of systems) {
      if (byId.has(system.id)) throw new DuplicateSystemError(system.id);
      byId.set(system.id, createSolarSystem(system)); // a frozen copy, so the caller cannot change it
    }

    const stargates: Adjacency = new Map();
    const jumpBridges: Adjacency = new Map();
    for (const { from, to, kind } of connections) {
      for (const end of [from, to]) {
        if (!byId.has(end)) throw new UnknownSystemError(end);
      }
      const adjacency = kind === "stargate" ? stargates : jumpBridges;
      link(adjacency, from, to);
      link(adjacency, to, from);
    }
    return new JumpGraph(byId, stargates, jumpBridges);
  }

  has(id: SystemId): boolean {
    return this.systems.has(id);
  }

  /** Throws UnknownSystemError if the system is not on the map. */
  system(id: SystemId): SolarSystem {
    const system = this.systems.get(id);
    if (system === undefined) throw new UnknownSystemError(id);
    return system;
  }

  /** The systems one jump away, sorted by id. Throws UnknownSystemError for an unknown system. */
  neighbors(id: SystemId, options: NeighborOptions = {}): readonly SystemId[] {
    this.system(id);
    const result = new Set(this.stargates.get(id));
    if (options.includeJumpBridges ?? true) {
      for (const neighbor of this.jumpBridges.get(id) ?? []) result.add(neighbor);
    }
    return [...result].sort((a, b) => a - b);
  }
}

function link(adjacency: Adjacency, from: SystemId, to: SystemId): void {
  const neighbors = adjacency.get(from) ?? new Set<SystemId>();
  neighbors.add(to);
  adjacency.set(from, neighbors);
}
