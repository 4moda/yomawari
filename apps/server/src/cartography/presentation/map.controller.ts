import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { NeighborhoodResponse } from "@yomawari/shared/map";
import { toSystemId } from "../../shared-kernel/system-id.value";
import {
  MAX_NEIGHBORHOOD_JUMPS,
  type GetNeighborhoodUseCase,
  type Neighborhood,
} from "../application/get-neighborhood.usecase";

/** Used when the query has no `jumps`. */
export const DEFAULT_NEIGHBORHOOD_JUMPS = 3;

const WHOLE_NUMBER = /^[0-9]+$/;

/** Answers map queries. Checks the raw query values; knows nothing about HTTP. */
export class MapController {
  constructor(private readonly getNeighborhood: GetNeighborhoodUseCase) {}

  /** Query: `system` (required), `jumps` (0 to MAX_NEIGHBORHOOD_JUMPS), `jumpBridges` (true/false). */
  neighborhood(query: Readonly<Record<string, string>>): NeighborhoodResponse | ApiErrorResponse {
    const { system, jumps = String(DEFAULT_NEIGHBORHOOD_JUMPS), jumpBridges = "true" } = query;
    const systemNumber = system !== undefined && WHOLE_NUMBER.test(system) ? Number(system) : 0;
    if (!Number.isSafeInteger(systemNumber) || systemNumber <= 0) {
      return apiError("badRequest", "system must be a system id (a positive whole number)");
    }
    const jumpCount = WHOLE_NUMBER.test(jumps) ? Number(jumps) : -1;
    if (jumpCount < 0 || jumpCount > MAX_NEIGHBORHOOD_JUMPS) {
      return apiError(
        "badRequest",
        `jumps must be a whole number from 0 to ${String(MAX_NEIGHBORHOOD_JUMPS)}`,
      );
    }
    if (jumpBridges !== "true" && jumpBridges !== "false") {
      return apiError("badRequest", "jumpBridges must be true or false");
    }

    const result = this.getNeighborhood.execute({
      systemId: toSystemId(systemNumber),
      jumps: jumpCount,
      includeJumpBridges: jumpBridges === "true",
    });
    if (result.kind === "unknownSystem") {
      return apiError("notFound", `System ${String(result.systemId)} is not on the map`);
    }
    return toResponse(result.neighborhood);
  }
}

/** Points are rounded to 0.1 of the box: finer than a screen pixel, and a smaller body. */
function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function toResponse(neighborhood: Neighborhood): NeighborhoodResponse {
  const { start, systems, connections, viewport, sdeVersion } = neighborhood;
  return {
    start,
    box: { width: viewport.width, height: viewport.height },
    systems: systems.map(({ id, name, securityStatus, securityBand, distance, point }) => ({
      id,
      name,
      securityStatus,
      securityBand,
      distance,
      point: point === null ? null : { x: round(point.x), y: round(point.y) },
    })),
    connections: connections.map(({ from, to, kind }) => ({ from, to, kind })),
    sdeBuildNumber: sdeVersion.buildNumber,
  };
}
