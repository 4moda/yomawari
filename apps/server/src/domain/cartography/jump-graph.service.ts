import type { SystemId } from "../../shared-kernel/system-id.value";
import { SelfLoopError, type Connection, type ConnectionKind, type Hop } from "./connection.value";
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
    private readonly byId: ReadonlyMap<SystemId, SolarSystem>,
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
    return this.byId.has(id);
  }

  /** Throws UnknownSystemError if the system is not on the map. */
  system(id: SystemId): SolarSystem {
    const system = this.byId.get(id);
    if (system === undefined) throw new UnknownSystemError(id);
    return system;
  }

  /** All systems, sorted by id. */
  systems(): readonly SolarSystem[] {
    return [...this.byId.values()].sort((a, b) => a.id - b.id);
  }

  /**
   * The jumps out of a system, sorted by the system they lead to, then stargate before Ansiblex.
   * Throws UnknownSystemError for an unknown system.
   */
  connectionsOf(id: SystemId, options: NeighborOptions = {}): readonly Hop[] {
    this.system(id);
    const hops: Hop[] = [...(this.stargates.get(id) ?? [])].map((to) => ({ to, kind: "stargate" }));
    if (options.includeJumpBridges ?? true) {
      for (const to of this.jumpBridges.get(id) ?? []) hops.push({ to, kind: "jumpBridge" });
    }
    return hops.sort((a, b) => a.to - b.to || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  }

  /** The systems one jump away, sorted by id. Throws UnknownSystemError for an unknown system. */
  neighbors(id: SystemId, options: NeighborOptions = {}): readonly SystemId[] {
    return [...new Set(this.connectionsOf(id, options).map((hop) => hop.to))];
  }

  /**
   * Returns a graph with the same systems and stargates plus the given Ansiblex jump bridges,
   * without mutating this graph. Reuses this graph when `connections` is empty.
   */
  withJumpBridges(connections: readonly Connection[]): JumpGraph {
    if (connections.length === 0) return this;
    const jumpBridges: Adjacency = new Map(
      [...this.jumpBridges.entries()].map(([id, neighbors]) => [id, new Set(neighbors)]),
    );
    for (const { from, to, kind } of connections) {
      if (kind !== "jumpBridge") {
        throw new RangeError(`withJumpBridges accepts only jumpBridge connections, got ${kind}`);
      }
      if (from === to) {
        throw new SelfLoopError(`A jumpBridge cannot connect system ${String(from)} to itself`);
      }
      for (const end of [from, to]) {
        if (!this.byId.has(end)) throw new UnknownSystemError(end);
      }
      link(jumpBridges, from, to);
      link(jumpBridges, to, from);
    }
    return new JumpGraph(this.byId, this.stargates, jumpBridges);
  }
}

/** Stargates come first: they need no fuel, so a route prefers them when both exist. */
const KIND_ORDER: Readonly<Record<ConnectionKind, number>> = { stargate: 0, jumpBridge: 1 };

function link(adjacency: Adjacency, from: SystemId, to: SystemId): void {
  const neighbors = adjacency.get(from) ?? new Set<SystemId>();
  neighbors.add(to);
  adjacency.set(from, neighbors);
}
