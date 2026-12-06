import type { SystemId } from "../../shared-kernel/system-id.value";
import type { Connection } from "../domain/connection.value";
import type { JumpGraph } from "../domain/jump-graph.service";
import { MapProjection, type Viewport } from "../domain/map-projection.service";
import { NeighborhoodFinder, type JumpDistance } from "../domain/neighborhood-finder.service";
import type { SdeVersion } from "../domain/sde-version.value";
import { securityBandOf, type SecurityBand } from "../domain/security-band.value";

/** The most jumps a neighbourhood may reach. From Jita, 10 jumps is 381 systems (SDE build 3772124). */
export const MAX_NEIGHBORHOOD_JUMPS = 10;

/**
 * The fixed logical box the systems are projected into. The web scales it with the SVG `viewBox`,
 * and the padding leaves room for the labels at the edges.
 */
export const NEIGHBORHOOD_VIEWPORT: Viewport = { width: 1000, height: 1000, padding: 50 };

export interface GetNeighborhoodInput {
  readonly systemId: SystemId;
  /** A whole number from 0 to MAX_NEIGHBORHOOD_JUMPS. */
  readonly jumps: number;
  readonly includeJumpBridges: boolean;
}

export interface NeighborhoodSystem {
  readonly id: SystemId;
  readonly name: string;
  readonly securityStatus: number;
  readonly securityBand: SecurityBand;
  readonly distance: JumpDistance;
  /** Where the system sits in NEIGHBORHOOD_VIEWPORT; null without a `position2D` (J-space). */
  readonly point: { readonly x: number; readonly y: number } | null;
}

export interface Neighborhood {
  readonly start: SystemId;
  /** Sorted by jump distance, then by id. The start comes first. */
  readonly systems: readonly NeighborhoodSystem[];
  /** The connections between the found systems, each pair and kind once, smaller id first. */
  readonly connections: readonly Connection[];
  readonly viewport: Viewport;
  readonly sdeVersion: SdeVersion;
}

export type GetNeighborhoodResult =
  | { readonly kind: "found"; readonly neighborhood: Neighborhood }
  | { readonly kind: "unknownSystem"; readonly systemId: SystemId };

/** The systems within N jumps of one system, the connections between them, and their places. */
export class GetNeighborhoodUseCase {
  private readonly finder: NeighborhoodFinder;
  private readonly projection = new MapProjection(NEIGHBORHOOD_VIEWPORT);

  constructor(
    private readonly graph: JumpGraph,
    private readonly sdeVersion: SdeVersion,
  ) {
    this.finder = new NeighborhoodFinder(graph);
  }

  /** Throws RangeError for `jumps` outside 0..MAX_NEIGHBORHOOD_JUMPS (the caller checks first). */
  execute(input: GetNeighborhoodInput): GetNeighborhoodResult {
    const { systemId, jumps, includeJumpBridges } = input;
    if (!Number.isSafeInteger(jumps) || jumps < 0 || jumps > MAX_NEIGHBORHOOD_JUMPS) {
      throw new RangeError(
        `jumps must be a whole number from 0 to ${String(MAX_NEIGHBORHOOD_JUMPS)}, got ${String(jumps)}`,
      );
    }
    if (!this.graph.has(systemId)) return { kind: "unknownSystem", systemId };

    const options = { includeJumpBridges };
    const nearby = this.finder
      .within([systemId], jumps, options)
      .map(({ systemId: id, distance }) => ({ system: this.graph.system(id), distance }));
    const projected = this.projection.project(nearby.map(({ system }) => system));
    const points = new Map(projected.points.map((p) => [p.systemId, { x: p.x, y: p.y }]));

    // Each pair from its smaller end only, so it is listed once; sorted by the ends.
    const ids = new Set(nearby.map(({ system }) => system.id));
    const connections: Connection[] = [];
    for (const from of [...ids].sort((a, b) => a - b)) {
      for (const { to, kind } of this.graph.connectionsOf(from, options)) {
        if (from < to && ids.has(to)) connections.push({ from, to, kind });
      }
    }

    return {
      kind: "found",
      neighborhood: {
        start: systemId,
        systems: nearby.map(({ system, distance }) => ({
          id: system.id,
          name: system.name,
          securityStatus: system.securityStatus,
          securityBand: securityBandOf(system),
          distance,
          point: points.get(system.id) ?? null,
        })),
        connections,
        viewport: NEIGHBORHOOD_VIEWPORT,
        sdeVersion: this.sdeVersion,
      },
    };
  }
}
