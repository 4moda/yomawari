import { apiError, isApiErrorResponse, type ApiErrorResponse } from "@yomawari/shared/api-error";
import type { JumpBridgePairInput, JumpBridgesResponse } from "@yomawari/shared/jump-bridges";
import {
  ANSIBLEX_SCOPES,
  AnsiblexSourceError,
} from "../../application/cartography/ansiblex-source.port";
import {
  SYNC_ANSIBLEX_USECASE_TOKEN,
  type SyncAnsiblexUseCase,
} from "../../application/cartography/sync-ansiblex.usecase";
import type { AuthEsiTokenResult } from "../identity/auth.controller";
import { inject } from "../../di/inject";
import { injectable } from "../../di/injectable";
import { createToken } from "../../di/token";
import type { CharacterId } from "@yomawari/shared/domain/shared-kernel/character-id.value";
import {
  JUMP_BRIDGES_USECASE_TOKEN,
  type JumpBridgesUseCase,
} from "../../application/cartography/jump-bridges.usecase";
import {
  SelfLoopError,
  type Connection,
} from "@yomawari/shared/domain/cartography/connection.value";
import {
  DuplicateJumpBridgeError,
  isAnsiblexSyncDue,
  WormholeJumpBridgeError,
} from "@yomawari/shared/domain/cartography/jump-bridge-set.entity";
import { UnknownSystemError } from "@yomawari/shared/domain/cartography/jump-graph.service";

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
    @inject(SYNC_ANSIBLEX_USECASE_TOKEN)
    private readonly ansiblex: SyncAnsiblexUseCase | null = null,
  ) {}

  async get(
    characterId: CharacterId,
    nowMs: () => number = Date.now,
  ): Promise<JumpBridgesResponse> {
    const set = await this.jumpBridges.getForCharacter(characterId);
    return { ...toResponse(set.bridges), syncDue: isAnsiblexSyncDue(set, nowMs()) };
  }

  async sync(
    characterId: CharacterId,
    esi: AuthEsiTokenResult,
    stillAuthenticated: () => Promise<boolean>,
    nowMs?: () => number,
  ): Promise<JumpBridgesResponse | ApiErrorResponse> {
    if (esi.refreshFailed || this.ansiblex === null)
      return apiError("unavailable", "Ansiblex sync unavailable");
    const token = esi.token;
    if (token !== null && token.characterId !== characterId)
      return apiError("forbidden", "Wrong character");
    if (token === null || !ANSIBLEX_SCOPES.every((scope) => token.scopes.includes(scope))) {
      return apiError("forbidden", "Ansiblex read scopes are required", { reason: "scopeMissing" });
    }
    try {
      const result = await this.ansiblex.sync(
        characterId,
        token.accessToken,
        stillAuthenticated,
        nowMs,
      );
      return result === "sessionEnded"
        ? apiError("unauthorized", "Login required")
        : toResponse(result);
    } catch (error) {
      // Codes only: an ESI message can hold the character or structure ID.
      const cause =
        error instanceof AnsiblexSourceError
          ? `stage=${error.stage}, reason=${error.reason}`
          : `stage=resolve_or_save, reason=${error instanceof Error ? error.name : "unknown"}`;
      console.warn(`Ansiblex sync failed (event=ansiblex_sync_failed, ${cause})`);
      return apiError("unavailable", "Ansiblex sync could not verify the results");
    }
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

function toResponse(bridges: readonly Connection[]): JumpBridgesResponse {
  return {
    bridges: bridges.map(({ from, to }) => ({
      from,
      to,
      kind: "jumpBridge",
    })),
  };
}

export const JUMP_BRIDGE_CONTROLLER_TOKEN = createToken<JumpBridgeController>(
  "cartography.JumpBridgeController",
);
