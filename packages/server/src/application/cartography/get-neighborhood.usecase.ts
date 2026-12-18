import { NEIGHBORHOOD_MAX_JUMPS } from "@yomawari/shared/map";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { SystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import type { Connection } from "@yomawari/shared/domain/cartography/connection.value";
import type { JumpGraph } from "@yomawari/shared/domain/cartography/jump-graph.service";
import {
  MapProjection,
  type Viewport,
} from "@yomawari/shared/domain/cartography/map-projection.service";
import {
  NeighborhoodFinder,
  type JumpDistance,
} from "@yomawari/shared/domain/cartography/neighborhood-finder.service";
import type { SdeVersion } from "@yomawari/shared/domain/cartography/sde-version.value";
import {
  securityBandOf,
  type SecurityBand,
} from "@yomawari/shared/domain/cartography/security-band.value";
import { JUMP_GRAPH_TOKEN, SDE_VERSION_TOKEN } from "./star-map.port";

/**
 * The fixed logical box the systems are projected into. The web scales it with the SVG `viewBox`,
 * and the padding leaves room for the labels at the edges.
 */
export const NEIGHBORHOOD_VIEWPORT: Viewport = { width: 1000, height: 1000, padding: 50 };

export interface GetNeighborhoodInput {
  readonly systemId: SystemId;
  /** A whole number from 0 to NEIGHBORHOOD_MAX_JUMPS. */
  readonly jumps: number;
  readonly includeJumpBridges: boolean;
  /** Extra Ansiblex jump bridges (e.g. a logged-in user's) to overlay on the base graph. */
  readonly jumpBridges?: readonly Connection[];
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
@injectable()
export class GetNeighborhoodUseCase {
  private readonly finder: NeighborhoodFinder;
  private readonly projection = new MapProjection(NEIGHBORHOOD_VIEWPORT);

  constructor(
    @inject(JUMP_GRAPH_TOKEN) private readonly graph: JumpGraph,
    @inject(SDE_VERSION_TOKEN) private readonly sdeVersion: SdeVersion,
  ) {
    this.finder = new NeighborhoodFinder(graph);
  }

  /** Throws RangeError for `jumps` outside 0..NEIGHBORHOOD_MAX_JUMPS (the caller checks first). */
  execute(input: GetNeighborhoodInput): GetNeighborhoodResult {
    const { systemId, jumps, includeJumpBridges, jumpBridges } = input;
    if (!Number.isSafeInteger(jumps) || jumps < 0 || jumps > NEIGHBORHOOD_MAX_JUMPS) {
      throw new RangeError(
        `jumps must be a whole number from 0 to ${String(NEIGHBORHOOD_MAX_JUMPS)}, got ${String(jumps)}`,
      );
    }
    if (!this.graph.has(systemId)) return { kind: "unknownSystem", systemId };

    const effectiveGraph =
      includeJumpBridges && jumpBridges !== undefined && jumpBridges.length > 0
        ? this.graph.withJumpBridges(jumpBridges)
        : this.graph;
    const finder =
      effectiveGraph === this.graph ? this.finder : new NeighborhoodFinder(effectiveGraph);

    const options = { includeJumpBridges };
    const nearby = finder
      .within([systemId], jumps, options)
      .map(({ systemId: id, distance }) => ({ system: effectiveGraph.system(id), distance }));
    const projected = this.projection.project(nearby.map(({ system }) => system));
    const points = new Map(projected.points.map((p) => [p.systemId, { x: p.x, y: p.y }]));

    // Each pair from its smaller end only, so it is listed once; sorted by the ends.
    const ids = new Set(nearby.map(({ system }) => system.id));
    const connections: Connection[] = [];
    for (const from of [...ids].sort((a, b) => a - b)) {
      for (const { to, kind } of effectiveGraph.connectionsOf(from, options)) {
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

export const GET_NEIGHBORHOOD_USECASE_TOKEN = createToken<GetNeighborhoodUseCase>(
  "cartography.GetNeighborhoodUseCase",
);
