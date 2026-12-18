import { apiError, type ApiErrorResponse } from "@yomawari/shared/api-error";
import {
  NEIGHBORHOOD_DEFAULT_JUMPS,
  NEIGHBORHOOD_MAX_JUMPS,
  type NeighborhoodResponse,
} from "@yomawari/shared/map";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import { toSystemId } from "@yomawari/shared/domain/shared-kernel/system-id.value";
import {
  GET_NEIGHBORHOOD_USECASE_TOKEN,
  type GetNeighborhoodUseCase,
  type Neighborhood,
} from "../../application/cartography/get-neighborhood.usecase";
import {
  JUMP_BRIDGES_USECASE_TOKEN,
  type JumpBridgesUseCase,
} from "../../application/cartography/jump-bridges.usecase";

const WHOLE_NUMBER = /^[0-9]+$/;

/** Answers map queries. Checks the raw query values; knows nothing about HTTP. */
@injectable()
export class MapController {
  constructor(
    @inject(GET_NEIGHBORHOOD_USECASE_TOKEN)
    private readonly getNeighborhood: GetNeighborhoodUseCase,
    @inject(JUMP_BRIDGES_USECASE_TOKEN)
    private readonly jumpBridges?: Pick<JumpBridgesUseCase, "getConnectionsForCharacter">,
  ) {}

  /** Query: `system` (required), `jumps` (0 to NEIGHBORHOOD_MAX_JUMPS), `jumpBridges` (true/false). */
  async neighborhood(
    query: Readonly<Record<string, string>>,
    characterId?: CharacterId,
  ): Promise<NeighborhoodResponse | ApiErrorResponse> {
    const { system, jumps = String(NEIGHBORHOOD_DEFAULT_JUMPS), jumpBridges = "true" } = query;
    const systemNumber = system !== undefined && WHOLE_NUMBER.test(system) ? Number(system) : 0;
    if (!Number.isSafeInteger(systemNumber) || systemNumber <= 0) {
      return apiError("badRequest", "system must be a system id (a positive whole number)");
    }
    const jumpCount = WHOLE_NUMBER.test(jumps) ? Number(jumps) : -1;
    if (jumpCount < 0 || jumpCount > NEIGHBORHOOD_MAX_JUMPS) {
      return apiError(
        "badRequest",
        `jumps must be a whole number from 0 to ${String(NEIGHBORHOOD_MAX_JUMPS)}`,
      );
    }
    if (jumpBridges !== "true" && jumpBridges !== "false") {
      return apiError("badRequest", "jumpBridges must be true or false");
    }

    const includeJumpBridges = jumpBridges === "true";
    const userBridges =
      includeJumpBridges && characterId !== undefined && this.jumpBridges !== undefined
        ? await this.jumpBridges.getConnectionsForCharacter(characterId)
        : undefined;

    const result = this.getNeighborhood.execute({
      systemId: toSystemId(systemNumber),
      jumps: jumpCount,
      includeJumpBridges,
      ...(userBridges !== undefined ? { jumpBridges: userBridges } : {}),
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

export const MAP_CONTROLLER_TOKEN = createToken<MapController>("cartography.MapController");
