import type { SecurityBand } from "./map";

/**
 * Path of the logged-in user's registered Ansiblex jump bridges.
 * GET returns the saved jump bridges (empty list when unsaved); PUT replaces them.
 * Requires an active session. Errors: ApiErrorResponse (api-error.ts).
 */
export const JUMP_BRIDGES_PATH = "/api/v1/characters/:characterId/jump-bridges";

export function jumpBridgesPath(characterId: number): string {
  return `/api/v1/characters/${String(characterId)}/jump-bridges`;
}

/** Maximum number of Ansiblex jump bridges one owner may register. */
export const JUMP_BRIDGES_MAX = 200;

/** One endpoint of an Ansiblex jump bridge, enriched with its system info. */
export interface JumpBridgeEndDto {
  readonly id: number;
  /** The SDE English name; never translated. */
  readonly name: string;
  /** The raw SDE value, -1.0 to 1.0. Format it by the rules in docs/domain/contexts.md. */
  readonly securityStatus: number;
  readonly securityBand: SecurityBand;
}

/** A two-way Ansiblex jump bridge, normalized with `from.id < to.id`. */
export interface JumpBridgeDto {
  readonly from: JumpBridgeEndDto;
  readonly to: JumpBridgeEndDto;
}

/** Body of `GET /api/jump-bridges` and successful `PUT /api/jump-bridges`. */
export interface JumpBridgesResponse {
  readonly bridges: readonly JumpBridgeDto[];
}

/** One Ansiblex pair supplied in `PUT /api/jump-bridges`; order of `from` and `to` does not matter. */
export interface JumpBridgePairInput {
  readonly from: number;
  readonly to: number;
}

/** Body of `PUT /api/jump-bridges`. */
export interface PutJumpBridgesRequest {
  readonly bridges: readonly JumpBridgePairInput[];
}
