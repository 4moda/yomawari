import { apiError, isApiErrorResponse, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { JumpBridgePairInput, JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "../../shared-kernel/character-id.value";
import {
  JUMP_BRIDGES_USECASE_TOKEN,
  type EnrichedJumpBridge,
  type JumpBridgesUseCase,
} from "../../application/cartography/jump-bridges.usecase";
import { SelfLoopError } from "../../domain/cartography/connection.value";
import {
  DuplicateJumpBridgeError,
  WormholeJumpBridgeError,
} from "../../domain/cartography/jump-bridge-set.entity";
import { UnknownSystemError } from "../../domain/cartography/jump-graph.service";

/**
 * Reading and updating a logged-in user's Ansiblex jump bridges.
 * Knows nothing about HTTP or identity internals: routes authenticate the session and pass the
 * resolved CharacterId here.
 */
@injectable()
export class JumpBridgeController {
  constructor(
    @inject(JUMP_BRIDGES_USECASE_TOKEN)
    private readonly jumpBridges: JumpBridgesUseCase,
  ) {}

  async get(characterId: CharacterId): Promise<JumpBridgesResponse> {
    const bridges = await this.jumpBridges.getForCharacter(characterId);
    return toResponse(bridges);
  }

  async update(
    characterId: CharacterId,
    body: unknown,
  ): Promise<JumpBridgesResponse | ApiErrorResponse> {
    const parsed = parsePutBody(body);
    if (isApiErrorResponse(parsed)) return parsed;
    try {
      const saved = await this.jumpBridges.saveForCharacter(characterId, parsed);
      return toResponse(saved);
    } catch (error) {
      if (isValidationError(error)) {
        return apiError("badRequest", error.message);
      }
      throw error;
    }
  }
}

function isValidationError(error: unknown): error is Error {
  return (
    error instanceof SelfLoopError ||
    error instanceof UnknownSystemError ||
    error instanceof DuplicateJumpBridgeError ||
    error instanceof WormholeJumpBridgeError ||
    error instanceof RangeError
  );
}

function parsePutBody(body: unknown): readonly JumpBridgePairInput[] | ApiErrorResponse {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return apiError("badRequest", "Request body must be a JSON object");
  }
  const { bridges } = body as Record<string, unknown>;
  if (!Array.isArray(bridges)) {
    return apiError("badRequest", "bridges must be an array");
  }
  const pairs: JumpBridgePairInput[] = [];
  for (const item of bridges) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return apiError("badRequest", "Each bridge must be an object with from and to system ids");
    }
    const { from, to } = item as Record<string, unknown>;
    if (typeof from !== "number" || typeof to !== "number") {
      return apiError("badRequest", "Each bridge must have numeric from and to system ids");
    }
    pairs.push({ from, to });
  }
  return pairs;
}

function toResponse(bridges: readonly EnrichedJumpBridge[]): JumpBridgesResponse {
  return {
    bridges: bridges.map(({ from, to }) => ({
      from: {
        id: from.id,
        name: from.name,
        securityStatus: from.securityStatus,
        securityBand: from.securityBand,
      },
      to: {
        id: to.id,
        name: to.name,
        securityStatus: to.securityStatus,
        securityBand: to.securityBand,
      },
    })),
  };
}

export const JUMP_BRIDGE_CONTROLLER_TOKEN = createToken<JumpBridgeController>(
  "cartography.JumpBridgeController",
);
