import type { SystemId } from "../../shared-kernel/system-id.value";
import type { Hop } from "./connection.value";
import type { JumpGraph } from "./jump-graph.service";

export interface RouteOptions {
  /** Systems the route must not pass through. The start and the end are never avoided. */
  readonly avoid?: readonly SystemId[];
  /** Whether Ansiblex jump bridges may be used. Default: true. */
  readonly includeJumpBridges?: boolean;
}

/** A route: the start, then each jump in order. The number of jumps is `hops.length`. */
export interface Route {
  readonly start: SystemId;
  readonly hops: readonly Hop[];
}

/** The systems of a route in order: the start, then where each jump leads. */
export function routeSystems(route: Route): readonly SystemId[] {
  return [route.start, ...route.hops.map((hop) => hop.to)];
}

/**
 * Plans the route with the fewest jumps. Later: safer-or-shorter preferences, and among routes of
 * the same length the one with the fewest Ansiblex jumps.
 */
export class RoutePlanner {
  constructor(private readonly graph: JumpGraph) {}

  /**
   * The shortest route, or null when the end cannot be reached. Among routes of the same length it
   * takes the lowest system id at each jump, counted from the start, and a stargate before an
   * Ansiblex. Throws UnknownSystemError for an unknown start or end.
   */
  plan(start: SystemId, end: SystemId, options: RouteOptions = {}): Route | null {
    this.graph.system(start);
    this.graph.system(end);
    if (start === end) return { start, hops: [] };
    const avoid = new Set(options.avoid);
    const neighborOptions = { includeJumpBridges: options.includeJumpBridges ?? true };

    // Breadth-first search. The graph lists jumps sorted by id, then stargate first, so the first
    // way found into each system is the one with the lowest ids.
    const cameBy = new Map<SystemId, { readonly from: SystemId; readonly hop: Hop }>();
    const queue: SystemId[] = [start];
    for (let i = 0; i < queue.length && !cameBy.has(end); i++) {
      const from = queue[i] as SystemId; // i < queue.length
      for (const hop of this.graph.connectionsOf(from, neighborOptions)) {
        if (hop.to === start || cameBy.has(hop.to)) continue;
        if (avoid.has(hop.to) && hop.to !== end) continue;
        cameBy.set(hop.to, { from, hop });
        queue.push(hop.to);
      }
    }
    if (!cameBy.has(end)) return null;

    // Walk back from the end to the start.
    const hops: Hop[] = [];
    for (let at: SystemId = end; at !== start;) {
      const step = cameBy.get(at);
      if (step === undefined) throw new Error("unreachable: every system on the way was found");
      hops.unshift(step.hop);
      at = step.from;
    }
    return { start, hops };
  }
}
